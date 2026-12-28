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
      if (sql.startsWith("SELECT payload_nonce")) {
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
      throw new Error("Unexpected pool query: " + sql);
    },
    async connect() {
      const client = {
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
          throw new Error("Unexpected client query: " + sql);
        },
        release() {},
      };
      return client;
    },
  };
  return pool;
}

const now = new Date("2026-12-28T12:00:00.000Z");
const session = {
  user: { sub: "google-oauth2|subject-123", sid: "idp-session-1", email: "analyst@example.org", email_verified: true },
  tokenSet: { accessToken: "sensitive-access-token", refreshToken: "sensitive-refresh-token" },
  expiresAt: Math.floor(now.getTime() / 1000) + 3600,
};

test("persists encrypted session data and resolves a stable internal user identity", async () => {
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => now });
  await store.set("a-cryptographically-random-session-reference", session);
  const row = [...pool.sessions.values()][0];
  assert.ok(row);
  assert.notEqual(row.payload_ciphertext.toString("utf8").includes("sensitive-access-token"), true);
  assert.deepEqual(await store.get("a-cryptographically-random-session-reference"), session);
  assert.equal(pool.identities.size, 1);
  assert.equal(pool.users.size, 1);
});

test("requires verified email for Auth0 database accounts but not social identities", async () => {
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => now });
  await assert.rejects(store.set("database-session-reference-12345", {
    user: { sub: "auth0|database-user", email: "unverified@example.org", email_verified: false },
    expiresAt: Math.floor(now.getTime() / 1000) + 3600,
  }), /verified email/);
  await store.set("social-session-reference-123456", {
    user: { sub: "github|verified-provider", email: "provider@example.org", email_verified: false },
    expiresAt: Math.floor(now.getTime() / 1000) + 3600,
  });
  assert.equal(pool.identities.size, 1);
});

test("does not silently merge two provider identities that share an email address", async () => {
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => now });
  await store.set("session-reference-provider-one", session);
  await store.set("session-reference-provider-two", {
    user: { sub: "github|subject-123", sid: "idp-session-2", email: "analyst@example.org", email_verified: true },
    expiresAt: Math.floor(now.getTime() / 1000) + 3600,
  });
  assert.equal(pool.identities.size, 2);
  assert.equal(pool.users.size, 2);
});

test("uses the canonical subject prefix rather than mutable linked-identity array order", async () => {
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => now });
  await store.set("canonical-subject-session-reference", {
    user: {
      sub: "google-oauth2|canonical-subject",
      identities: [{ provider: "github", user_id: "linked-provider-user" }],
      email: "canonical@example.org",
      email_verified: true,
    },
    expiresAt: Math.floor(now.getTime() / 1000) + 3600,
  });
  assert.equal(pool.identities.has("google-oauth2|google-oauth2|canonical-subject"), true);
  assert.equal(pool.identities.has("github|google-oauth2|canonical-subject"), false);
});

test("reuses the same internal identity on subsequent logins", async () => {
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => now });
  await store.set("session-reference-first-login", session);
  await store.set("session-reference-second-login", session);
  assert.equal(pool.identities.size, 1);
  assert.equal(pool.users.size, 1);
});

test("revokes a single session, all sessions for an identity, and expired sessions", async () => {
  const pool = fakePool();
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => now });
  await store.set("session-reference-one-123456", session);
  await store.set("session-reference-two-123456", session);
  assert.equal(pool.sessions.size, 2);
  await store.delete("session-reference-one-123456");
  assert.equal(pool.sessions.size, 1);
  await store.deleteByLogoutToken({ sid: "idp-session-1" });
  assert.equal(pool.sessions.size, 0);
  await store.set("session-reference-three-123456", session);
  await store.deleteByLogoutToken({ sub: "google-oauth2|subject-123" });
  assert.equal(pool.sessions.size, 0);
});

test("fails closed on missing key, malformed payloads, and expired sessions", async () => {
  const pool = fakePool();
  assert.throws(() => createPostgresAuthSessionStore({ pool }), /32-byte/);
  const store = createPostgresAuthSessionStore({ pool, encryptionKey: randomBytes(32), clock: () => now });
  await assert.rejects(store.set("session-reference-valid-length", { user: {} }), /verified subject/);
  await assert.rejects(store.set("session-reference-valid-length", {
    ...session, expiresAt: Math.floor(now.getTime() / 1000) - 1,
  }), /expired/);
  await assert.rejects(store.get("short"), /identifier/);
});
