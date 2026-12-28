import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from "node:crypto";

const DEFAULT_SESSION_SECONDS = 7 * 24 * 60 * 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fail(message) {
  return new TypeError(message);
}

function readKey(value) {
  if (Buffer.isBuffer(value) && value.length === 32) return Buffer.from(value);
  if (typeof value !== "string") throw fail("A 32-byte session encryption key is required");
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value) {
    throw fail("CASEFILE_SESSION_ENCRYPTION_KEY must be base64-encoded 32-byte key material");
  }
  return key;
}

function sessionSubject(session) {
  const user = session?.user;
  const subject = user?.sub ?? session?.userInfo?.sub;
  if (typeof subject !== "string" || !subject.trim() || subject.length > 255) {
    throw fail("Auth0 session must contain a verified subject claim");
  }
  return subject;
}

function providerFor(session, subject) {
  // The verified OIDC subject is the canonical external identity. Do not use
  // identities[0], which may change order when a provider account is linked.
  const separator = subject.indexOf("|");
  const provider = separator > 0 ? subject.slice(0, separator) : "oidc";
  if (!/^[a-z0-9_-]{1,64}$/i.test(provider)) throw fail("Identity provider claim is invalid");
  return provider;
}

function sessionIdpSid(session) {
  const sid = session?.user?.sid ?? session?.idTokenClaims?.sid ?? session?.tokenSet?.claims?.sid;
  return typeof sid === "string" && sid.length <= 255 ? sid : null;
}

function expiryFor(session, now, lifetimeSeconds) {
  const candidate = session?.expiresAt ?? session?.expires_at ?? session?.exp;
  let timestamp;
  if (typeof candidate === "number" && Number.isFinite(candidate)) {
    timestamp = candidate > 10_000_000_000 ? candidate : candidate * 1000;
  } else if (typeof candidate === "string" && Number.isFinite(Date.parse(candidate))) {
    timestamp = Date.parse(candidate);
  }
  const maximum = now + lifetimeSeconds * 1000;
  const expiry = timestamp === undefined ? maximum : Math.min(timestamp, maximum);
  if (expiry <= now) throw fail("Cannot persist an expired Auth0 session");
  return new Date(expiry);
}

/**
 * Stateful Auth0 session adapter. Session bodies (including tokens) are
 * AES-256-GCM encrypted before PostgreSQL persistence. Session IDs are HMACed
 * before indexing, and the SDK cookie contains only the encrypted reference.
 *
 * Adapter contract: async get(id), set(id, data), delete(id),
 * deleteByLogoutToken({ sid, sub }).
 */
export function createPostgresAuthSessionStore({
  pool,
  encryptionKey,
  clock = () => new Date(),
  sessionLifetimeSeconds = DEFAULT_SESSION_SECONDS,
} = {}) {
  if (!pool || typeof pool.query !== "function") throw fail("A PostgreSQL pool is required");
  if (!Number.isSafeInteger(sessionLifetimeSeconds) || sessionLifetimeSeconds < 60
    || sessionLifetimeSeconds > 31 * 24 * 60 * 60) {
    throw fail("Session lifetime must be between 60 seconds and 31 days");
  }
  const key = readKey(encryptionKey);
  const sessionIdHashKey = createHmac("sha256", key).update("casefile-auth-session-id-hmac-v1").digest();
  const hashId = (id) => {
    if (typeof id !== "string" || id.length < 16 || id.length > 512) throw fail("Session identifier is invalid");
    return createHmac("sha256", sessionIdHashKey).update(id, "utf8").digest("hex");
  };
  const encrypt = (value) => {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    const serialized = JSON.stringify(value);
    if (Buffer.byteLength(serialized, "utf8") > 256 * 1024) throw fail("Auth0 session payload exceeds the storage limit");
    const ciphertext = Buffer.concat([cipher.update(serialized, "utf8"), cipher.final()]);
    return { nonce, ciphertext, tag: cipher.getAuthTag() };
  };
  const decrypt = (row) => {
    if (!Buffer.isBuffer(row.payload_ciphertext) || row.payload_ciphertext.length > 256 * 1024) {
      throw fail("Stored Auth0 session payload is invalid");
    }
    const decipher = createDecipheriv("aes-256-gcm", key, row.payload_nonce);
    decipher.setAuthTag(row.payload_tag);
    const plaintext = Buffer.concat([decipher.update(row.payload_ciphertext), decipher.final()]);
    return JSON.parse(plaintext.toString("utf8"));
  };

  async function resolveInternalUser(client, session) {
    const subject = sessionSubject(session);
    const provider = providerFor(session, subject);
    if (provider === "auth0" && session.user?.email_verified !== true) {
      throw fail("CASEFILE requires verified email for database-connection accounts");
    }
    const email = typeof session.user?.email === "string" && session.user.email.length <= 320
      ? session.user.email
      : null;
    const emailVerified = session.user?.email_verified === true;

    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [provider + "|" + subject]);
    const existing = await client.query(
      "SELECT identity.user_id, users.disabled_at FROM casefile_user_identities AS identity JOIN casefile_users AS users ON users.id = identity.user_id WHERE identity.provider = $1 AND identity.subject = $2 FOR UPDATE OF identity, users",
      [provider, subject],
    );
    if (existing.rows.length) {
      if (existing.rows[0].disabled_at) throw fail("CASEFILE account is disabled");
      await client.query(
        "UPDATE casefile_user_identities SET email = $3, email_verified = $4, last_seen_at = now() WHERE provider = $1 AND subject = $2",
        [provider, subject, email, emailVerified],
      );
      return { userId: existing.rows[0].user_id, subject, sid: sessionIdpSid(session) };
    }

    const userId = randomUUID();
    await client.query("INSERT INTO casefile_users (id) VALUES ($1::uuid)", [userId]);
    await client.query(
      "INSERT INTO casefile_user_identities (id, user_id, provider, subject, email, email_verified, created_at, last_seen_at) " +
      "VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, now(), now())",
      [randomUUID(), userId, provider, subject, email, emailVerified],
    );
    return { userId, subject, sid: sessionIdpSid(session) };
  }

  return Object.freeze({
    async get(id) {
      const idHash = hashId(id);
      const result = await pool.query(
        "SELECT payload_nonce, payload_ciphertext, payload_tag, expires_at " +
        "FROM casefile_auth_sessions WHERE session_id_hash = $1 AND expires_at > $2",
        [idHash, clock()],
      );
      if (!result.rows.length) {
        await pool.query("DELETE FROM casefile_auth_sessions WHERE session_id_hash = $1 AND expires_at <= $2", [idHash, clock()]);
        return undefined;
      }
      return decrypt(result.rows[0]);
    },

    async set(id, session) {
      if (!session || typeof session !== "object" || Array.isArray(session)) {
        throw fail("Auth0 session payload must be an object");
      }
      const idHash = hashId(id);
      const now = clock();
      const expiresAt = expiryFor(session, now, sessionLifetimeSeconds);
      const encrypted = encrypt(session);
      const client = await pool.connect();
      let began = false;
      try {
        await client.query("BEGIN");
        began = true;
        const identity = await resolveInternalUser(client, session);
        await client.query(
          "INSERT INTO casefile_auth_sessions " +
          "(session_id_hash, user_id, user_sub, idp_sid, payload_nonce, payload_ciphertext, payload_tag, expires_at, created_at, updated_at) " +
          "VALUES ($1, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $9) " +
          "ON CONFLICT (session_id_hash) DO UPDATE SET user_id = EXCLUDED.user_id, user_sub = EXCLUDED.user_sub, " +
          "idp_sid = EXCLUDED.idp_sid, payload_nonce = EXCLUDED.payload_nonce, payload_ciphertext = EXCLUDED.payload_ciphertext, " +
          "payload_tag = EXCLUDED.payload_tag, expires_at = EXCLUDED.expires_at, updated_at = EXCLUDED.updated_at",
          [idHash, identity.userId, identity.subject, identity.sid, encrypted.nonce, encrypted.ciphertext, encrypted.tag, expiresAt, now],
        );
        await client.query("COMMIT");
        began = false;
      } catch (error) {
        if (began) await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async delete(id) {
      await pool.query("DELETE FROM casefile_auth_sessions WHERE session_id_hash = $1", [hashId(id)]);
    },

    async deleteByLogoutToken({ sid, sub } = {}) {
      if ((sid !== undefined && (typeof sid !== "string" || !sid.trim()))
        || (sub !== undefined && (typeof sub !== "string" || !sub.trim()))) {
        throw fail("Logout token claims are invalid");
      }
      if (!sid && !sub) return;
      if (sid) {
        await pool.query("DELETE FROM casefile_auth_sessions WHERE idp_sid = $1", [sid]);
      } else {
        await pool.query("DELETE FROM casefile_auth_sessions WHERE user_sub = $1", [sub]);
      }
    },

    async deleteAllForUser(userId) {
      if (typeof userId !== "string" || !UUID.test(userId)) throw fail("Internal user ID must be a UUID");
      await pool.query("DELETE FROM casefile_auth_sessions WHERE user_id = $1::uuid", [userId]);
    },
  });
}
