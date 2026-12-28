import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from "node:crypto";

const DEFAULT_ABSOLUTE_SECONDS = 3 * 24 * 60 * 60;
const DEFAULT_INACTIVITY_SECONDS = 12 * 60 * 60;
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

function identityFor(stateData) {
  const user = stateData?.user;
  const subject = user?.sub;
  if (typeof subject !== "string" || !subject.trim() || subject.length > 255) {
    throw fail("Auth0 state data must contain a verified subject claim");
  }
  const separator = subject.indexOf("|");
  const provider = separator > 0 ? subject.slice(0, separator) : "oidc";
  if (!/^[a-z0-9_-]{1,64}$/i.test(provider)) throw fail("Identity provider claim is invalid");
  if (provider === "auth0" && user.email_verified !== true) {
    throw fail("CASEFILE requires verified email for database-connection accounts");
  }
  const email = typeof user.email === "string" && user.email.length <= 320 ? user.email : null;
  const emailVerified = user.email_verified === true;
  const sid = typeof stateData.internal?.sid === "string" && stateData.internal.sid.length <= 255
    ? stateData.internal.sid
    : null;
  const createdAt = stateData.internal?.createdAt;
  if (!Number.isFinite(createdAt) || createdAt <= 0) {
    throw fail("Auth0 state data must contain its internal creation timestamp");
  }
  return { subject, provider, email, emailVerified, sid, createdAt };
}

function expiryFor(stateData, now, absoluteDurationSeconds, inactivityDurationSeconds) {
  const identity = identityFor(stateData);
  const absoluteExpiry = identity.createdAt * 1000 + absoluteDurationSeconds * 1000;
  const inactivityExpiry = now.getTime() + inactivityDurationSeconds * 1000;
  const providerExpiry = Number.isFinite(stateData.sessionExpiresAt)
    ? stateData.sessionExpiresAt * 1000
    : Number.POSITIVE_INFINITY;
  const expiry = Math.min(absoluteExpiry, inactivityExpiry, providerExpiry);
  if (expiry <= now.getTime()) throw fail("Cannot persist an expired Auth0 session");
  return new Date(expiry);
}

/**
 * Stateful Auth0 session adapter for @auth0/auth0-express.
 *
 * The SDK passes StateData (user claims, ID/refresh/access tokens and internal
 * session bookkeeping). Encrypt the entire object before PostgreSQL storage.
 * Session identifiers are HMACed; the browser receives only the SDK's
 * encrypted reference. update() is atomic so a concurrent logout cannot be
 * undone by a rolling-session write.
 */
export function createPostgresAuthSessionStore({
  pool,
  encryptionKey,
  clock = () => new Date(),
  absoluteDurationSeconds = DEFAULT_ABSOLUTE_SECONDS,
  inactivityDurationSeconds = DEFAULT_INACTIVITY_SECONDS,
} = {}) {
  if (!pool || typeof pool.query !== "function" || typeof pool.connect !== "function") {
    throw fail("A PostgreSQL pool is required");
  }
  for (const [name, value] of Object.entries({
    absoluteDurationSeconds,
    inactivityDurationSeconds,
  })) {
    if (!Number.isSafeInteger(value) || value < 60 || value > 31 * 24 * 60 * 60) {
      throw fail(name + " must be between 60 seconds and 31 days");
    }
  }

  const key = readKey(encryptionKey);
  const sessionIdHashKey = createHmac("sha256", key).update("casefile-auth-session-id-hmac-v1").digest();

  const hashId = (id) => {
    if (typeof id !== "string" || id.length < 16 || id.length > 512) {
      throw fail("Session identifier is invalid");
    }
    return createHmac("sha256", sessionIdHashKey).update(id, "utf8").digest("hex");
  };

  const encrypt = (value, idHash, userId) => {
    const serialized = JSON.stringify(value);
    if (typeof serialized !== "string" || Buffer.byteLength(serialized, "utf8") > 256 * 1024) {
      throw fail("Auth0 session payload exceeds the storage limit");
    }
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(Buffer.from(idHash + ":" + userId, "utf8"));
    const ciphertext = Buffer.concat([cipher.update(serialized, "utf8"), cipher.final()]);
    return { nonce, ciphertext, tag: cipher.getAuthTag() };
  };

  const decrypt = (row, idHash) => {
    if (!Buffer.isBuffer(row.payload_ciphertext) || row.payload_ciphertext.length > 256 * 1024) {
      throw fail("Stored Auth0 session payload is invalid");
    }
    const decipher = createDecipheriv("aes-256-gcm", key, row.payload_nonce);
    decipher.setAAD(Buffer.from(idHash + ":" + row.user_id, "utf8"));
    decipher.setAuthTag(row.payload_tag);
    const plaintext = Buffer.concat([decipher.update(row.payload_ciphertext), decipher.final()]);
    return JSON.parse(plaintext.toString("utf8"));
  };

  async function findInternalUser(client, identity) {
    const result = await client.query(
      "SELECT identity.user_id, users.disabled_at FROM casefile_user_identities AS identity " +
      "JOIN casefile_users AS users ON users.id = identity.user_id " +
      "WHERE identity.provider = $1 AND identity.subject = $2 FOR UPDATE OF identity, users",
      [identity.provider, identity.subject],
    );
    if (!result.rows.length) return null;
    if (result.rows[0].disabled_at) throw fail("CASEFILE account is disabled");
    return result.rows[0].user_id;
  }

  async function createOrFindInternalUser(client, identity) {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [identity.provider + "|" + identity.subject],
    );
    const existingUserId = await findInternalUser(client, identity);
    if (existingUserId) {
      await client.query(
        "UPDATE casefile_user_identities SET email = $3, email_verified = $4, last_seen_at = now() " +
        "WHERE provider = $1 AND subject = $2",
        [identity.provider, identity.subject, identity.email, identity.emailVerified],
      );
      return existingUserId;
    }

    const userId = randomUUID();
    await client.query("INSERT INTO casefile_users (id) VALUES ($1::uuid)", [userId]);
    await client.query(
      "INSERT INTO casefile_user_identities " +
      "(id, user_id, provider, subject, email, email_verified, created_at, last_seen_at) " +
      "VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, now(), now())",
      [randomUUID(), userId, identity.provider, identity.subject, identity.email, identity.emailVerified],
    );
    return userId;
  }

  async function persist(idHash, stateData, { onlyIfExists = false } = {}) {
    if (!stateData || typeof stateData !== "object" || Array.isArray(stateData)) {
      throw fail("Auth0 state data must be an object");
    }
    const identity = identityFor(stateData);
    const now = clock();
    let expiresAt;
    try {
      expiresAt = expiryFor(stateData, now, absoluteDurationSeconds, inactivityDurationSeconds);
    } catch (error) {
      if (onlyIfExists && error.message === "Cannot persist an expired Auth0 session") return false;
      throw error;
    }
    const client = await pool.connect();
    let began = false;
    try {
      await client.query("BEGIN");
      began = true;
      let userId;
      if (onlyIfExists) {
        userId = await findInternalUser(client, identity);
        if (!userId) {
          await client.query("ROLLBACK");
          began = false;
          return false;
        }
        const encrypted = encrypt(stateData, idHash, userId);
        const updated = await client.query(
          "UPDATE casefile_auth_sessions AS sessions SET " +
          "payload_nonce = $4, payload_ciphertext = $5, payload_tag = $6, expires_at = $7, updated_at = $8 " +
          "FROM casefile_users AS users WHERE sessions.session_id_hash = $1 " +
          "AND sessions.user_id = $2::uuid AND sessions.user_sub = $3 " +
          "AND sessions.user_id = users.id AND users.disabled_at IS NULL " +
          "AND sessions.expires_at > $8 RETURNING sessions.session_id_hash",
          [idHash, userId, identity.subject, encrypted.nonce, encrypted.ciphertext, encrypted.tag, expiresAt, now],
        );
        if (!updated.rows.length) {
          await client.query("ROLLBACK");
          began = false;
          return false;
        }
        await client.query(
          "UPDATE casefile_user_identities SET email = $3, email_verified = $4, last_seen_at = now() " +
          "WHERE provider = $1 AND subject = $2 AND user_id = $5::uuid",
          [identity.provider, identity.subject, identity.email, identity.emailVerified, userId],
        );
      } else {
        userId = await createOrFindInternalUser(client, identity);
        const encrypted = encrypt(stateData, idHash, userId);
        await client.query(
          "INSERT INTO casefile_auth_sessions " +
          "(session_id_hash, user_id, user_sub, idp_sid, payload_nonce, payload_ciphertext, payload_tag, expires_at, created_at, updated_at) " +
          "VALUES ($1, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $9) " +
          "ON CONFLICT (session_id_hash) DO UPDATE SET user_id = EXCLUDED.user_id, user_sub = EXCLUDED.user_sub, " +
          "idp_sid = EXCLUDED.idp_sid, payload_nonce = EXCLUDED.payload_nonce, payload_ciphertext = EXCLUDED.payload_ciphertext, " +
          "payload_tag = EXCLUDED.payload_tag, expires_at = EXCLUDED.expires_at, updated_at = EXCLUDED.updated_at",
          [idHash, userId, identity.subject, identity.sid, encrypted.nonce, encrypted.ciphertext, encrypted.tag, expiresAt, now],
        );
      }
      await client.query("COMMIT");
      began = false;
      return onlyIfExists ? true : undefined;
    } catch (error) {
      if (began) await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  return Object.freeze({
    async get(id) {
      const idHash = hashId(id);
      const now = clock();
      const result = await pool.query(
        "SELECT user_id, payload_nonce, payload_ciphertext, payload_tag, expires_at " +
        "FROM casefile_auth_sessions WHERE session_id_hash = $1 AND expires_at > $2",
        [idHash, now],
      );
      if (!result.rows.length) {
        await pool.query(
          "DELETE FROM casefile_auth_sessions WHERE session_id_hash = $1 AND expires_at <= $2",
          [idHash, now],
        );
        return undefined;
      }
      return decrypt(result.rows[0], idHash);
    },

    async set(id, stateData) {
      await persist(hashId(id), stateData);
    },

    async update(id, stateData) {
      return persist(hashId(id), stateData, { onlyIfExists: true });
    },

    async delete(id) {
      await pool.query("DELETE FROM casefile_auth_sessions WHERE session_id_hash = $1", [hashId(id)]);
    },

    async deleteByLogoutToken({ sid, sub } = {}) {
      if ((sid !== undefined && (typeof sid !== "string" || !sid.trim()))
        || (sub !== undefined && (typeof sub !== "string" || !sub.trim()))) {
        throw fail("Logout token claims are invalid");
      }
      if (sid) {
        await pool.query("DELETE FROM casefile_auth_sessions WHERE idp_sid = $1", [sid]);
      } else if (sub) {
        await pool.query("DELETE FROM casefile_auth_sessions WHERE user_sub = $1", [sub]);
      }
    },

    async deleteAllForUser(userId) {
      if (typeof userId !== "string" || !UUID.test(userId)) throw fail("Internal user ID must be a UUID");
      await pool.query("DELETE FROM casefile_auth_sessions WHERE user_id = $1::uuid", [userId]);
    },

    async pruneExpiredSessions(limit = 1000) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw fail("Prune limit is invalid");
      const result = await pool.query(
        "WITH expired AS (SELECT session_id_hash FROM casefile_auth_sessions " +
        "WHERE expires_at <= $1 ORDER BY expires_at ASC LIMIT $2 FOR UPDATE SKIP LOCKED) " +
        "DELETE FROM casefile_auth_sessions AS sessions USING expired " +
        "WHERE sessions.session_id_hash = expired.session_id_hash RETURNING sessions.session_id_hash",
        [clock(), limit],
      );
      return result.rowCount ?? result.rows.length;
    },
  });
}
