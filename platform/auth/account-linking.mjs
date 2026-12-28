import { randomUUID } from "node:crypto";
import { resolveInternalUser } from "./workspace-service.mjs";

const PROVIDERS = Object.freeze({
  github: Object.freeze({ connection: "github", expectedProvider: "github" }),
  google: Object.freeze({ connection: "google-oauth2", expectedProvider: "google-oauth2" }),
  facebook: Object.freeze({ connection: "facebook", expectedProvider: "facebook" }),
  "email-password": Object.freeze({
    connection: "Username-Password-Authentication",
    expectedProvider: "auth0",
  }),
});
const FRESH_AUTH_WINDOW_MS = 5 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function error(code, message) {
  const result = new Error(message);
  result.code = code;
  return result;
}

function providerForSubject(subject) {
  if (typeof subject !== "string" || !subject.trim() || subject.length > 255) {
    throw error("UNAUTHENTICATED", "A verified identity session is required");
  }
  const separator = subject.indexOf("|");
  const provider = separator > 0 ? subject.slice(0, separator) : "oidc";
  if (!/^[a-z0-9_-]{1,64}$/i.test(provider)) {
    throw error("INVALID_IDENTITY_PROVIDER", "The authenticated identity provider is invalid");
  }
  return provider;
}

function requireFreshAuthentication(session, now) {
  const authTime = session?.user?.auth_time;
  if (!Number.isSafeInteger(authTime) || authTime <= 0
    || now.getTime() - authTime * 1000 > FRESH_AUTH_WINDOW_MS
    || authTime * 1000 - now.getTime() > 30_000) {
    throw error("FRESH_AUTH_REQUIRED", "Sign in again to prove control of this identity");
  }
}

async function getSession(request) {
  const session = await request?.auth0?.client?.getSession();
  if (typeof session?.user?.sub !== "string") {
    throw error("UNAUTHENTICATED", "A verified identity session is required");
  }
  return session;
}

async function withActor(pool, userId, operation) {
  const client = await pool.connect();
  let began = false;
  try {
    await client.query("BEGIN");
    began = true;
    await client.query("SELECT set_config('casefile.actor_id', $1, true)", [userId]);
    const result = await operation(client);
    await client.query("COMMIT");
    began = false;
    return result;
  } catch (cause) {
    if (began) await client.query("ROLLBACK").catch(() => {});
    throw cause;
  } finally {
    client.release();
  }
}

export function createAccountLinkingService({ pool, catalogue = [], clock = () => new Date() } = {}) {
  if (!pool || typeof pool.query !== "function" || typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool is required");
  }

  return Object.freeze({
    async begin({ request, provider } = {}) {
      const providerConfig = PROVIDERS[provider];
      const configuredMethod = catalogue.find((method) => method.id === provider && method.enabled === true);
      if (!providerConfig || !configuredMethod) {
        throw error("INVALID_LINK_PROVIDER", "This sign-in method is not configured for linking");
      }
      const session = await getSession(request);
      const primarySubject = session.user.sub;
      const primaryUserId = await resolveInternalUser(request, pool);
      const attemptId = randomUUID();
      const requestId = randomUUID();
      const now = clock();
      const expiresAt = new Date(now.getTime() + 10 * 60 * 1000);

      await pool.query(
        "UPDATE casefile_identity_link_attempts SET status = 'expired', updated_at = $1 " +
        "WHERE primary_user_id = $2::uuid AND status IN ('pending_secondary', 'pending_primary_confirmation') " +
        "AND expires_at <= $1",
        [now, primaryUserId],
      );
      const active = await pool.query(
        "SELECT id FROM casefile_identity_link_attempts WHERE primary_user_id = $1::uuid " +
        "AND status IN ('pending_secondary', 'pending_primary_confirmation') AND expires_at > $2",
        [primaryUserId, now],
      );
      if (active.rows.length >= 1) {
        throw error("TOO_MANY_LINK_ATTEMPTS", "Finish or cancel an existing identity-link attempt first");
      }
      try {
        await pool.query(
          "INSERT INTO casefile_identity_link_attempts " +
          "(id, primary_user_id, primary_subject, expected_provider, status, expires_at, request_id, created_at, updated_at) " +
          "VALUES ($1::uuid, $2::uuid, $3, $4, 'pending_secondary', $5, $6, $7, $7)",
          [attemptId, primaryUserId, primarySubject, providerConfig.expectedProvider, expiresAt, requestId, now],
        );
      } catch (cause) {
        if (cause?.code === "23505") {
          throw error("TOO_MANY_LINK_ATTEMPTS", "Finish or cancel the active identity-link attempt first");
        }
        throw cause;
      }
      return Object.freeze({
        attemptId,
        connection: providerConfig.connection,
        returnTo: "/auth/link/secondary-complete?attemptId=" + attemptId,
      });
    },

    async completeSecondary({ request, attemptId } = {}) {
      if (typeof attemptId !== "string" || !UUID.test(attemptId)) {
        throw error("INVALID_LINK_ATTEMPT", "Identity-link attempt is invalid");
      }
      const session = await getSession(request);
      const now = clock();
      requireFreshAuthentication(session, now);
      const secondarySubject = session.user.sub;
      const actualProvider = providerForSubject(secondarySubject);
      const secondaryUserId = await resolveInternalUser(request, pool);
      const result = await pool.query(
        "UPDATE casefile_identity_link_attempts SET secondary_subject = $2, secondary_user_id = $3::uuid, " +
        "secondary_authenticated_at = to_timestamp($4), status = 'pending_primary_confirmation', updated_at = $5 " +
        "WHERE id = $1::uuid AND status = 'pending_secondary' AND expires_at > $5 " +
        "AND expected_provider = $6 AND primary_subject <> $2 AND primary_user_id <> $3::uuid " +
        "RETURNING id",
        [attemptId, secondarySubject, secondaryUserId, session.user.auth_time, now, actualProvider],
      );
      if (!result.rows.length) {
        throw error("LINK_PROOF_REJECTED", "The second identity did not match the pending link request");
      }
      return Object.freeze({ attemptId, secondaryProvider: actualProvider });
    },

    async pendingForPrimary({ request, attemptId } = {}) {
      if (typeof attemptId !== "string" || !UUID.test(attemptId)) return null;
      const session = await getSession(request);
      const primaryUserId = await resolveInternalUser(request, pool);
      const result = await pool.query(
        "SELECT id, expected_provider, primary_subject, expires_at FROM casefile_identity_link_attempts " +
        "WHERE id = $1::uuid AND primary_user_id = $2::uuid AND primary_subject = $3 " +
        "AND status = 'pending_primary_confirmation' AND expires_at > $4 LIMIT 1",
        [attemptId, primaryUserId, session.user.sub, clock()],
      );
      if (!result.rows.length) return null;
      return Object.freeze({
        id: result.rows[0].id,
        provider: result.rows[0].expected_provider,
        primaryProvider: providerForSubject(result.rows[0].primary_subject),
        expiresAt: result.rows[0].expires_at,
      });
    },

    async pruneExpiredAttempts(limit = 1000) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) {
        throw new TypeError("Identity-link cleanup limit is invalid");
      }
      const result = await pool.query(
        "WITH expired AS (SELECT id FROM casefile_identity_link_attempts " +
        "WHERE status IN ('pending_secondary', 'pending_primary_confirmation') AND expires_at <= $1 " +
        "ORDER BY expires_at ASC LIMIT $2 FOR UPDATE SKIP LOCKED) " +
        "UPDATE casefile_identity_link_attempts AS attempts SET status = 'expired', updated_at = $1 " +
        "FROM expired WHERE attempts.id = expired.id RETURNING attempts.id",
        [clock(), limit],
      );
      return result.rowCount ?? result.rows.length;
    },

    async confirm({ request, attemptId } = {}) {
      if (typeof attemptId !== "string" || !UUID.test(attemptId)) {
        throw error("INVALID_LINK_ATTEMPT", "Identity-link attempt is invalid");
      }
      const session = await getSession(request);
      const now = clock();
      requireFreshAuthentication(session, now);
      const primarySubject = session.user.sub;
      const primaryUserId = await resolveInternalUser(request, pool);

      return withActor(pool, primaryUserId, async (client) => {
        const primaryProvider = providerForSubject(primarySubject);
        const primaryIdentity = await client.query(
          "SELECT identity.user_id, users.disabled_at FROM casefile_user_identities AS identity " +
          "JOIN casefile_users AS users ON users.id = identity.user_id " +
          "WHERE identity.provider = $1 AND identity.subject = $2 FOR UPDATE OF identity, users",
          [primaryProvider, primarySubject],
        );
        if (primaryIdentity.rows.length !== 1 || primaryIdentity.rows[0].user_id !== primaryUserId
          || primaryIdentity.rows[0].disabled_at) {
          throw error("PRIMARY_IDENTITY_CHANGED", "The original CASEFILE identity changed during linking");
        }
        const attemptResult = await client.query(
          "SELECT * FROM casefile_identity_link_attempts WHERE id = $1::uuid " +
          "AND primary_user_id = $2::uuid AND primary_subject = $3 " +
          "AND status = 'pending_primary_confirmation' AND expires_at > $4 FOR UPDATE",
          [attemptId, primaryUserId, primarySubject, now],
        );
        const attempt = attemptResult.rows[0];
        if (!attempt) throw error("LINK_ATTEMPT_EXPIRED_OR_INVALID", "The identity-link attempt is expired or no longer valid");
        const secondaryProvider = providerForSubject(attempt.secondary_subject);
        if (secondaryProvider !== attempt.expected_provider || attempt.secondary_user_id === primaryUserId) {
          throw error("LINK_PROOF_REJECTED", "The second identity does not match the link request");
        }

        const secondaryIdentity = await client.query(
          "SELECT identity.user_id, users.disabled_at FROM casefile_user_identities AS identity " +
          "JOIN casefile_users AS users ON users.id = identity.user_id " +
          "WHERE identity.provider = $1 AND identity.subject = $2 FOR UPDATE OF identity, users",
          [secondaryProvider, attempt.secondary_subject],
        );
        if (secondaryIdentity.rows.length !== 1
          || secondaryIdentity.rows[0].user_id !== attempt.secondary_user_id
          || secondaryIdentity.rows[0].disabled_at) {
          throw error("SECONDARY_IDENTITY_CHANGED", "The second identity is no longer available to link");
        }

        const identityCount = await client.query(
          "SELECT count(*)::integer AS count FROM casefile_user_identities WHERE user_id = $1::uuid",
          [attempt.secondary_user_id],
        );
        if (identityCount.rows[0].count !== 1) {
          throw error("SECONDARY_ACCOUNT_HAS_MULTIPLE_IDENTITIES", "The second account has other linked identities and needs separate review");
        }

        const workspaceData = await client.query(
          "SELECT casefile_identity_link_has_workspace_data($1::uuid, $2::uuid) AS has_workspace_data",
          [primaryUserId, attempt.secondary_user_id],
        );
        if (workspaceData.rows[0].has_workspace_data) {
          throw error("SECONDARY_ACCOUNT_HAS_WORKSPACE_DATA", "The second account has workspace access or ownership; transfer it explicitly before linking");
        }

        const moved = await client.query(
          "UPDATE casefile_user_identities SET user_id = $1::uuid " +
          "WHERE provider = $2 AND subject = $3 AND user_id = $4::uuid RETURNING id",
          [primaryUserId, secondaryProvider, attempt.secondary_subject, attempt.secondary_user_id],
        );
        if (moved.rows.length !== 1) {
          throw error("SECONDARY_IDENTITY_CHANGED", "The second identity changed during linking");
        }
        await client.query(
          "UPDATE casefile_users SET disabled_at = COALESCE(disabled_at, $2) WHERE id = $1::uuid",
          [attempt.secondary_user_id, now],
        );
        await client.query(
          "DELETE FROM casefile_auth_sessions WHERE user_id = $1::uuid",
          [attempt.secondary_user_id],
        );
        await client.query(
          "UPDATE casefile_identity_link_attempts SET status = 'completed', completed_at = $2, updated_at = $2 " +
          "WHERE id = $1::uuid",
          [attemptId, now],
        );
        await client.query(
          "INSERT INTO casefile_identity_link_events " +
          "(id, attempt_id, primary_user_id, secondary_user_id, primary_subject, secondary_subject, " +
          "secondary_provider, action, occurred_at, request_id, metadata) " +
          "VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7, 'identity.linked', $8, $9, $10::jsonb)",
          [
            randomUUID(),
            attemptId,
            primaryUserId,
            attempt.secondary_user_id,
            primarySubject,
            attempt.secondary_subject,
            secondaryProvider,
            now,
            attempt.request_id,
            JSON.stringify({ method: "dual-reauthentication", workspaceDataMerged: false }),
          ],
        );
        return Object.freeze({ ok: true, provider: secondaryProvider });
      });
    },
  });
}

export const accountLinkProviders = Object.freeze(Object.keys(PROVIDERS));
