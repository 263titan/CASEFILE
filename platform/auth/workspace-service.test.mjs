import assert from "node:assert/strict";
import test from "node:test";
import { createPrivateWorkspace, getWorkspaceSummary, listUserWorkspaces } from "./workspace-service.mjs";

const userId = "8d7d2c9c-8b91-4a7a-8d2c-7e4d9c2a1234";
const workspaceId = "4c3c7d2b-4e6a-4f1e-8b4d-5c9a1b2d3456";

function fakePool({ workspaces = [] } = {}) {
  const calls = [];
  const pool = {
    calls,
    async query(sql, values = []) {
      calls.push({ sql, values });
      throw new Error("Unexpected pool query: " + sql);
    },
    async connect() {
      return {
        async query(sql, values = []) {
          calls.push({ sql, values });
          if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK"
            || sql.startsWith("SELECT set_config")
            || sql.startsWith("SELECT pg_advisory_xact_lock")
            || sql.startsWith("UPDATE casefile_user_identities")
            || sql.startsWith("INSERT INTO casefile_users")
            || sql.startsWith("INSERT INTO casefile_user_identities")) return { rows: [] };
          if (sql.startsWith("SELECT mapping.user_id")) return { rows: [{ user_id: userId }] };
          if (sql.startsWith("SELECT workspace.id")) return { rows: workspaces };
          if (sql.startsWith("SELECT id, name, kind, created_at FROM casefile_workspaces")) return { rows: [{ id: workspaceId, name: "Private casework", kind: "individual", created_at: new Date("2026-12-28T12:00:00.000Z") }] };
          if (sql.startsWith("INSERT INTO casefile_workspaces")) {
            return { rows: [{ id: values[0], name: values[1], kind: "individual", created_at: new Date("2026-12-28T12:00:00.000Z") }] };
          }
          if (sql.startsWith("INSERT INTO casefile_workspace_memberships")) return { rows: [] };
          if (sql.startsWith("INSERT INTO casefile_audit_events")) return { rows: [] };
          throw new Error("Unexpected client query: " + sql);
        },
        release() {},
      };
    },
  };
  return pool;
}

const request = { auth0: { client: { getSession: async () => ({ user: { sub: "github|researcher-1" } }) } } };

test("lists only the authenticated user's active workspace memberships", async () => {
  const pool = fakePool({ workspaces: [{
    id: workspaceId, name: "Private casework", kind: "individual",
    created_at: new Date("2026-12-28T12:00:00.000Z"), role: "owner",
  }] });
  const result = await listUserWorkspaces({ request, pool });
  assert.equal(result.length, 1);
  assert.equal(result[0].id, workspaceId);
  assert.equal(result[0].role, "owner");
  assert.ok(pool.calls.some((call) => call.sql.startsWith("SELECT set_config('casefile.actor_id'")));
  assert.match(pool.calls.find((call) => call.sql.startsWith("SELECT workspace.id")).sql, /membership\.user_id = \$1::uuid/);
});

test("workspace creation is explicit and atomically inserts owner membership and audit event", async () => {
  const pool = fakePool();
  const created = await createPrivateWorkspace({ request, pool, name: "My private workspace" });
  assert.equal(created.name, "My private workspace");
  assert.equal(created.kind, "individual");
  assert.equal(created.role, "owner");
  assert.equal(pool.calls.filter((call) => call.sql.startsWith("INSERT INTO casefile_workspaces")).length, 1);
  assert.equal(pool.calls.filter((call) => call.sql.startsWith("INSERT INTO casefile_workspace_memberships")).length, 1);
  assert.equal(pool.calls.filter((call) => call.sql.startsWith("INSERT INTO casefile_audit_events")).length, 1);
  assert.equal(pool.calls.at(-1).sql, "COMMIT");
});

test("workspace detail requires a trusted membership decision before querying tenant data", async () => {
  const pool = fakePool();
  let decisionInput;
  const result = await getWorkspaceSummary({
    request,
    pool,
    workspaceId,
    resolveWorkspaceRequest: async (input) => {
      decisionInput = input;
      return { ok: true, context: { actorId: userId, role: "reader" } };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.workspace.id, workspaceId);
  assert.equal(result.workspace.role, "reader");
  assert.equal(decisionInput.action, "workspace.read");
  assert.equal(decisionInput.workspaceId, workspaceId);
  assert.ok(pool.calls.some((call) => call.sql.startsWith("SELECT set_config('casefile.actor_id'")));
});

test("workspace detail does not query data after authorization denial", async () => {
  const pool = fakePool();
  const result = await getWorkspaceSummary({
    request,
    pool,
    workspaceId,
    resolveWorkspaceRequest: async () => ({ ok: false, status: 403, error: "forbidden" }),
  });
  assert.deepEqual(result, { ok: false, status: 403, error: "forbidden" });
  assert.equal(pool.calls.some((call) => call.sql.startsWith("SELECT id, name, kind, created_at FROM casefile_workspaces")), false);
});

test("does not create a workspace for an unauthenticated user", async () => {
  const pool = fakePool();
  await assert.rejects(createPrivateWorkspace({
    request: { auth0: { client: { getSession: async () => null } } }, pool, name: "No identity",
  }), (error) => error.code === "UNAUTHENTICATED");
  assert.equal(pool.calls.filter((call) => call.sql.startsWith("INSERT")).length, 0);
});

test("rejects invalid workspace names before database writes", async () => {
  const pool = fakePool();
  await assert.rejects(createPrivateWorkspace({ request, pool, name: " " }), (error) => error.code === "INVALID_WORKSPACE_NAME");
  assert.equal(pool.calls.filter((call) => call.sql.startsWith("INSERT")).length, 0);
});
