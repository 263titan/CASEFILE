import { randomUUID } from "node:crypto";

const PROVIDER = /^[a-z0-9_-]{1,64}$/;
const SUBJECT = /^[a-z0-9_-]{1,64}\|[^\s]{1,190}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function identityFromSession(session) {
  const user = session?.user;
  if (!user || typeof user.sub !== "string" || !SUBJECT.test(user.sub)) return null;
  const separator = user.sub.indexOf("|");
  const provider = user.sub.slice(0, separator).toLowerCase();
  if (!PROVIDER.test(provider)) return null;
  const email = typeof user.email === "string" && user.email.length <= 320 && EMAIL.test(user.email)
    ? user.email.trim().toLowerCase()
    : null;
  return {
    provider,
    subject: user.sub,
    email,
    emailVerified: user.email_verified === true,
  };
}

/**
 * Creates or resolves the internal CASEFILE identity from the verified Auth0
 * session. It never creates workspace membership and never looks up users by
 * email. A transaction-scoped advisory lock serializes first login for a
 * provider subject; the unique provider/subject constraint remains authoritative.
 */
export async function ensureAuthenticatedIdentity({ request, pool } = {}) {
  if (!pool || typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool is required");
  }
  const session = await request?.auth0?.client?.getSession();
  const identity = identityFromSession(session);
  if (!identity) {
    const error = new Error("A verified Auth0 identity session is required");
    error.code = "UNAUTHENTICATED";
    throw error;
  }

  const client = await pool.connect();
  let began = false;
  try {
    await client.query("BEGIN");
    began = true;
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [identity.provider + "|" + identity.subject.slice(identity.subject.indexOf("|") + 1)]);
    const existing = await client.query(
      "SELECT mapping.user_id, users.disabled_at FROM casefile_user_identities AS mapping " +
      "JOIN casefile_users AS users ON users.id = mapping.user_id " +
      "WHERE mapping.provider = $1 AND mapping.subject = $2 LIMIT 2",
      [identity.provider, identity.subject],
    );
    if (existing.rows.length > 1) {
      const error = new Error("CASEFILE identity mapping is ambiguous");
      error.code = "IDENTITY_MAPPING_AMBIGUOUS";
      throw error;
    }

    if (existing.rows.length === 1 && existing.rows[0].disabled_at) {
      const error = new Error("CASEFILE identity is disabled");
      error.code = "IDENTITY_DISABLED";
      throw error;
    }

    let userId;
    if (existing.rows.length === 1) {
      userId = existing.rows[0].user_id;
      await client.query(
        "UPDATE casefile_user_identities SET email = $3, email_verified = $4, last_seen_at = now() " +
        "WHERE provider = $1 AND subject = $2",
        [identity.provider, identity.subject, identity.email, identity.emailVerified],
      );
    } else {
      userId = randomUUID();
      await client.query("INSERT INTO casefile_users (id) VALUES ($1::uuid)", [userId]);
      await client.query(
        "INSERT INTO casefile_user_identities " +
        "(id, user_id, provider, subject, email, email_verified) " +
        "VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6)",
        [randomUUID(), userId, identity.provider, identity.subject, identity.email, identity.emailVerified],
      );
    }
    await client.query("COMMIT");
    began = false;
    return userId;
  } catch (error) {
    if (began) await client.query("ROLLBACK").catch(() => {});
    if (error?.code !== "IDENTITY_MAPPING_AMBIGUOUS" && error?.code !== "IDENTITY_DISABLED") {
      const unavailable = new Error("CASEFILE identity store is unavailable", { cause: error });
      unavailable.code = "IDENTITY_STORE_UNAVAILABLE";
      throw unavailable;
    }
    throw error;
  } finally {
    client.release();
  }
}
