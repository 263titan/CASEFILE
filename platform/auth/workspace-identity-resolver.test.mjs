import assert from "node:assert/strict";
import test from "node:test";
import { createAuth0WorkspaceResolver } from "./workspace-identity-resolver.mjs";

const userId = "8d7d2c9c-8b91-4a7a-8d2c-7e4d9c2a1234";
const workspaceId = "4c3c7d2b-4e6a-4f1e-8b4d-5c9a1b2d3456";

function fakePool({ identityRows = [{ user_id: userId }], membershipRows = [] } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, values) {
      calls.push({ sql, values });
      throw new Error("Unexpected pool query");
    },
    async connect() {
      return {
        async query(sql, values) {
          calls.push({ sql, values });
          if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK"
            || sql.startsWith("SELECT set_config")
            || sql.startsWith("SELECT pg_advisory_xact_lock")
            || sql.startsWith("UPDATE casefile_user_identities")) return { rows: [] };
          if (sql.startsWith("SELECT mapping.user_id")) return { rows: identityRows };
          if (sql.startsWith("SELECT workspace_id, user_id, role, status")) return { rows: membershipRows };
          throw new Error("Unexpected client query");
        },
        release() {},
      };
    },
  };
}

test("resolves identity only from a server-verified Auth0 subject", async () => {
  const pool = fakePool();
  const resolver = createAuth0WorkspaceResolver({ pool });
  const result = await resolver({
    request: { auth0: { client: { getSession: async () => ({ user: { sub: "github|123", email: "same@example.org" } }) } } },
    workspaceId,
    action: "workspace.read",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "forbidden");
  assert.equal(pool.calls.find((call) => call.sql.startsWith("SELECT pg_advisory_xact_lock")).values[0], "github|github|123");
});

test("rejects absent sessions and never uses email as an identity fallback", async () => {
  const pool = fakePool();
  const resolver = createAuth0WorkspaceResolver({ pool });
  const absent = await resolver({ request: { auth0: { client: { getSession: async () => null } } }, workspaceId, action: "workspace.read" });
  assert.equal(absent.error, "unauthenticated");
  assert.equal(pool.calls.length, 0);
});

test("loads only active membership for the exact internal user and workspace", async () => {
  const pool = fakePool({ membershipRows: [{
    workspace_id: workspaceId, user_id: userId, role: "reader", status: "active",
  }] });
  const resolver = createAuth0WorkspaceResolver({ pool });
  const result = await resolver({
    request: { auth0: { client: { getSession: async () => ({ user: { sub: "github|123" } }) } } },
    workspaceId,
    action: "workspace.read",
  });
  assert.equal(result.ok, true);
  assert.equal(result.context.actorId, userId);
  assert.equal(result.context.workspaceId, workspaceId);
  assert.equal(result.context.role, "reader");
  assert.equal(Object.isFrozen(result.context), true);
  assert.ok(pool.calls.some((call) => call.sql.startsWith("SELECT set_config('casefile.actor_id'")));
});

test("denies missing membership and unknown subjects without granting access", async () => {
  const pool = fakePool({ membershipRows: [] });
  const resolver = createAuth0WorkspaceResolver({ pool });
  const result = await resolver({
    request: { auth0: { client: { getSession: async () => ({ user: { sub: "github|123" } }) } } },
    workspaceId,
    action: "workspace.read",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "forbidden");
});

test("denies disabled internal identities as unauthenticated", async () => {
  const pool = fakePool({ identityRows: [{ user_id: userId, disabled_at: new Date() }] });
  const resolver = createAuth0WorkspaceResolver({ pool });
  const result = await resolver({
    request: { auth0: { client: { getSession: async () => ({ user: { sub: "github|disabled" } }) } } },
    workspaceId,
    action: "workspace.read",
  });
  assert.equal(result.error, "unauthenticated");
});

test("rejects ambiguous identity mappings instead of selecting one", async () => {
  const pool = fakePool({ identityRows: [{ user_id: userId }, { user_id: userId }] });
  const resolver = createAuth0WorkspaceResolver({ pool });
  const result = await resolver({
    request: { auth0: { client: { getSession: async () => ({ user: { sub: "github|123" } }) } } },
    workspaceId,
    action: "workspace.read",
  });
  assert.equal(result.error, "unauthenticated");
});
