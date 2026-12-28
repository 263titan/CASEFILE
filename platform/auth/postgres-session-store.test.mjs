import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createPostgresAuthSessionStore } from "./postgres-session-store.mjs";

function fakePool() {
  const sessions = new Map();
  const identities = new Map();
  const users = new Set();
  const pool = {
    sessions,
    identities,
    users,
    async query(sql, values = []) {
      if (sql.startsWith("SELECT user_id, payload_nonce")) {
        const row = sessions.get(values[0]);
        return { rows: row && row.expires_at > values[1] ? [row] : [] };
      }
      if (sql.startsWith("DELETE FROM casefile_auth_sessions WHERE session_id_hash")) {
        sessions.delete(values[0]);
        return { rows: [] };
      }
      if (sql.startsWith("DELETE FROM casefile_auth_sessions WHERE idp_sid")) {
        for (const [id, row] of sessions) if (row.idp_sid === values[0]) sessions.delete(id);
        return { rows: [] };
      }
      if (sql.startsWith("DELETE FROM casefile_auth_sessions WHERE user_sub")) {
        for (const [id, row] of sessions) if (row.user_sub === values[0]) sessions.delete(id);
        return { rows: [] };
      }
      if (sql.startsWith("DELETE FROM casefile_auth_sessions WHERE user_id")) {
        for (const [id, row] of sessions) if (row.user_id === values[0]) sessions.delete(id);
        return { rows: [] };
      }
      if (sql.startsWith("WITH expired AS")) {
        let deleted = 0;
        for (const [id, row] of sessions) {
          if (row.expires_at <= values[0] && deleted < values[1]) {
            sessions.delete(id);
            deleted += 1;
          }
        }
        return { rows: Array.from({ length: deleted }), rowCount: deleted };
      }
      throw new Error("Unexpected pool query: " + sql);
    },
    async connect() {
      return {
        async query(sql, values = []) {
          if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK"
            || sql.startsWith("SELECT pg_advisory_xact_lock")) return { rows: [] };
          if (sql.startsWith("SELECT identity.user_id, users.disabled_at")) {
            const userId = identities.get(values[0] + "|" + values[1]);
            return { rows: userId ? [{ user_id: userId, disabled_at: null }] : [] };
          }
          if (sql.startsWith("UPDATE casefile_user_identities")) return { rows: [] };
          if (sql.startsWith("INSERT INTO casefile_users")) {
            users.add(values[0]);
            return { rows: [] };
          }
          if (sql.startsWith("INSERT INTO casefile_user_identities")) {
            identities.set(values[2] + "|" + values[3], values[1]);
            return { rows: [] };
          }
          if (sql.startsWith("INSERT INTO casefile_auth_sessions")) {
            sessions.set(values[0], {
              session_id_hash: values[0],
              user_id: values[1],
              user_sub: values[2],
              idp_sid: values[3],
              payload_nonce: values[4],
              payload_ciphertext: values[5],
              payload_tag: values[6],
              expires_at: values[7],
            });
            return { rows: [] };
          }
          if (sql.startsWith("UPDATE casefile_auth_sessions AS sessions SET")) {
            const row = sessions.get(values[0]);
            if (!row || row.user_id !== values[1] || row.user_sub !== values[2] || row.expires_at <= values[7]) {
              return { rows: [] };
            }
            Object.assign(row, {
              payload_nonce: values[3],
              payload_ciphertext: values[4],
              payload_tag: values[5],
              expires_at: values[6],
            });
            return { rows: [{ session_id_hash: values[0] }] };
          }
          throw new Error("Unexpected client query: " + sql);
        },
        release() {},
      };
    },
  };
  return pool;
}

const initialTime = new Date("2026-12-28T12:00:00.000Z");
const stateData = {
  user: { sub: "google-oauth2|subject-123", sid: "id-token-sid", email: "analyst@example.org", email_verified: true },
  idToken: "sensitive-id-token",
  refreshToken: "sensitive-refresh-token",
  tokenSets: [{ audience: "https://api.casefile.example", accessToken: "sensitive-access-token", expiresAt: 1798462800, scope: "openid" }],
  internal: { sid: "idp-session-1", createdAt: Math.floor(initialTime.getTime() / 1000) },
};

test("persists encrypted Auth0 StateData and resolves a stable internal user identity", async () => {
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => initialTime });
  await store.set("a-cryptographically-random-session-reference", stateData);
  const row = [...pool.sessions.values()][0];
  assert.ok(row);
  assert.equal(row.payload_ciphertext.toString("utf8").includes("sensitive-access-token"), false);
  assert.deepEqual(await store.get("a-cryptographically-random-session-reference"), stateData);
  assert.equal(pool.identities.size, 1);
  assert.equal(pool.users.size, 1);
});

test("authenticates encrypted session payloads against their database session and user identity", async () => {
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => initialTime });
  await store.set("session-reference-aad-binding-123", stateData);
  const row = [...pool.sessions.values()][0];
  row.user_id = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  await assert.rejects(store.get("session-reference-aad-binding-123"));
});

test("does not silently merge two provider identities that share an email address", async () => {
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => initialTime });
  await store.set("session-reference-provider-one", stateData);
  await store.set("session-reference-provider-two", {
    ...stateData,
    user: { ...stateData.user, sub: "github|subject-123" },
    internal: { ...stateData.internal, sid: "idp-session-2" },
  });
  assert.equal(pool.identities.size, 2);
  assert.equal(pool.users.size, 2);
});

test("requires verified email for Auth0 database accounts but not social identities", async () => {
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => initialTime });
  await assert.rejects(store.set("database-session-reference-12345", {
    ...stateData,
    user: { sub: "auth0|database-user", email: "unverified@example.org", email_verified: false },
  }), /verified email/);
  await store.set("social-session-reference-123456", {
    ...stateData,
    user: { sub: "github|verified-provider", email: "provider@example.org", email_verified: false },
  });
  assert.equal(pool.identities.size, 1);
});

test("uses canonical subject prefix rather than mutable linked-identity array order", async () => {
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => initialTime });
  await store.set("canonical-subject-session-reference", {
    ...stateData,
    user: {
      ...stateData.user,
      sub: "google-oauth2|canonical-subject",
      identities: [{ provider: "github", user_id: "linked-provider-user" }],
    },
  });
  assert.equal(pool.identities.has("google-oauth2|google-oauth2|canonical-subject"), true);
  assert.equal(pool.identities.has("github|google-oauth2|canonical-subject"), false);
});

test("reuses the same internal identity on subsequent logins", async () => {
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => initialTime });
  await store.set("session-reference-first-login", stateData);
  await store.set("session-reference-second-login", stateData);
  assert.equal(pool.identities.size, 1);
  assert.equal(pool.users.size, 1);
});

test("atomic update renews an existing session but never recreates a logged-out session", async () => {
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => initialTime });
  const id = "session-reference-atomic-update-123";
  await store.set(id, stateData);
  assert.equal(await store.update(id, stateData), true);
  await store.delete(id);
  assert.equal(await store.update(id, stateData), false);
  assert.equal(pool.sessions.size, 0);
});

test("rolling update renews inactivity expiry without extending the absolute lifetime", async () => {
  let current = initialTime;
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({
    pool,
    encryptionKey: randomBytes(32),
    clock: () => current,
    absoluteDurationSeconds: 3 * 24 * 60 * 60,
    inactivityDurationSeconds: 60 * 60,
  });
  const id = "session-reference-rolling-expiry-123";
  await store.set(id, stateData);
  const row = [...pool.sessions.values()][0];
  const firstExpiry = row.expires_at;
  current = new Date(initialTime.getTime() + 30 * 60 * 1000);
  assert.equal(await store.update(id, stateData), true);
  assert.ok(row.expires_at > firstExpiry);
  current = new Date(initialTime.getTime() + 3 * 24 * 60 * 60 * 1000);
  assert.equal(await store.update(id, stateData), false);
});

test("back-channel logout revokes one sid or all subject sessions when sid is absent", async () => {
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => initialTime });
  await store.set("session-reference-one-123456", stateData);
  await store.set("session-reference-two-123456", {
    ...stateData,
    internal: { ...stateData.internal, sid: "idp-session-2" },
  });
  await store.deleteByLogoutToken({ sid: "idp-session-1", sub: stateData.user.sub });
  assert.equal(pool.sessions.size, 1);
  await store.deleteByLogoutToken({ sub: stateData.user.sub });
  assert.equal(pool.sessions.size, 0);
});

test("prunes expired sessions and supports account-wide revocation", async () => {
  let current = initialTime;
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({
    pool,
    encryptionKey: randomBytes(32),
    clock: () => current,
    absoluteDurationSeconds: 3600,
    inactivityDurationSeconds: 60,
  });
  await store.set("session-reference-prune-test-123", stateData);
  current = new Date(initialTime.getTime() + 61_000);
  assert.equal(await store.pruneExpiredSessions(10), 1);
  await store.set("session-reference-revoke-all-123", {
    ...stateData,
    internal: { ...stateData.internal, createdAt: Math.floor(current.getTime() / 1000) },
  });
  const userId = [...pool.users][0];
  await store.deleteAllForUser(userId);
  assert.equal(pool.sessions.size, 0);
});

test("fails closed on missing keys, malformed state data, oversized payloads and expired sessions", async () => {
  const pool = fakePool();
  assert.throws(() => createPostgresAuthSessionStore({ pool }), /32-byte/);
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => initialTime });
  await assert.rejects(store.set("session-reference-valid-length", { user: {} }), /verified subject/);
  await assert.rejects(store.set("session-reference-valid-length", {
    ...stateData,
    sessionExpiresAt: Math.floor(initialTime.getTime() / 1000) - 1,
  }), /expired/);
  await assert.rejects(store.set("session-reference-valid-length", {
    ...stateData,
    oversizedClaim: "x".repeat(300 * 1024),
  }), /storage limit/);
  await assert.rejects(store.get("short"), /identifier/);
});
