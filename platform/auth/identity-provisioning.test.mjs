import assert from "node:assert/strict";
import test from "node:test";
import { ensureAuthenticatedIdentity } from "./identity-provisioning.mjs";

const existingId = "8d7d2c9c-8b91-4a7a-8d2c-7e4d9c2a1234";

function fakePool({ existing = [], failInsert = false } = {}) {
  const calls = [];
  const pool = {
    calls,
    async connect() {
      return {
        async query(sql, values = []) {
          calls.push({ sql, values });
          if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK"
            || sql.startsWith("SELECT pg_advisory_xact_lock")
            || sql.startsWith("UPDATE casefile_user_identities")) return { rows: [] };
          if (sql.startsWith("SELECT mapping.user_id")) return { rows: existing };
          if (sql.startsWith("INSERT INTO casefile_users")) {
            if (failInsert) throw new Error("simulated identity store failure");
            return { rows: [] };
          }
          if (sql.startsWith("INSERT INTO casefile_user_identities")) return { rows: [] };
          throw new Error("Unexpected query: " + sql);
        },
        release() {},
      };
    },
  };
  return pool;
}

function request(sub, email = "analyst@example.org", verified = true) {
  return {
    auth0: {
      client: {
        getSession: async () => ({
          user: { sub, email, email_verified: verified },
        }),
      },
    },
  };
}

test("first verified sign-in provisions one internal identity without workspace membership", async () => {
  const pool = fakePool();
  const userId = await ensureAuthenticatedIdentity({ request: request("github|analyst-1"), pool });
  assert.match(userId, /^[0-9a-f-]{36}$/i);
  assert.equal(pool.calls.filter((call) => call.sql.startsWith("INSERT INTO casefile_users")).length, 1);
  assert.equal(pool.calls.filter((call) => call.sql.startsWith("INSERT INTO casefile_user_identities")).length, 1);
  assert.equal(pool.calls.some((call) => call.sql.includes("casefile_workspace_memberships")), false);
  assert.equal(pool.calls.at(-1).sql, "COMMIT");
});

test("subsequent sign-in resolves the same internal identity and refreshes provider metadata", async () => {
  const pool = fakePool({ existing: [{ user_id: existingId }] });
  const userId = await ensureAuthenticatedIdentity({ request: request("google-oauth2|analyst-1"), pool });
  assert.equal(userId, existingId);
  assert.equal(pool.calls.filter((call) => call.sql.startsWith("UPDATE casefile_user_identities")).length, 1);
  assert.equal(pool.calls.some((call) => call.sql.startsWith("INSERT INTO casefile_users")), false);
});

test("same email on different provider subjects never links or merges identities", async () => {
  const pool = fakePool();
  const first = await ensureAuthenticatedIdentity({ request: request("github|one"), pool });
  const second = await ensureAuthenticatedIdentity({ request: request("google-oauth2|two"), pool });
  assert.notEqual(first, second);
  const identityWrites = pool.calls.filter((call) => call.sql.startsWith("INSERT INTO casefile_user_identities"));
  assert.equal(identityWrites.length, 2);
  assert.equal(identityWrites[0].values[4], "analyst@example.org");
  assert.equal(identityWrites[1].values[4], "analyst@example.org");
});

test("unverified email is stored as unverified metadata and is not used as an identity key", async () => {
  const pool = fakePool();
  await ensureAuthenticatedIdentity({ request: request("auth0|database-user", "analyst@example.org", false), pool });
  const insert = pool.calls.find((call) => call.sql.startsWith("INSERT INTO casefile_user_identities"));
  assert.equal(insert.values[2], "auth0");
  assert.equal(insert.values[5], false);
});

test("refuses to reactivate an internally disabled identity", async () => {
  const pool = fakePool({ existing: [{ user_id: existingId, disabled_at: new Date("2026-12-28T00:00:00.000Z") }] });
  await assert.rejects(
    ensureAuthenticatedIdentity({ request: request("github|disabled"), pool }),
    (error) => error.code === "IDENTITY_DISABLED",
  );
  assert.equal(pool.calls.at(-1).sql, "ROLLBACK");
});

test("rejects absent or malformed provider subjects without database writes", async () => {
  const pool = fakePool();
  await assert.rejects(ensureAuthenticatedIdentity({
    request: { auth0: { client: { getSession: async () => ({ user: { sub: "malformed" } }) } } },
    pool,
  }), (error) => error.code === "UNAUTHENTICATED");
  assert.equal(pool.calls.length, 0);
});

test("rolls back an incomplete first-login identity provisioning transaction", async () => {
  const pool = fakePool({ failInsert: true });
  await assert.rejects(ensureAuthenticatedIdentity({ request: request("github|broken"), pool }), (error) => error.code === "IDENTITY_STORE_UNAVAILABLE" && error.cause?.message === "simulated identity store failure");
  assert.equal(pool.calls.at(-1).sql, "ROLLBACK");
});
