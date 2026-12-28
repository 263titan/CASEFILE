import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { createWorkspaceInvitationService } from "./workspace-invitations.mjs";

const now = new Date("2026-12-28T12:00:00.000Z");
const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const workspaceId = "11111111-1111-4111-8111-111111111111";
const pepper = "test-only-invitation-pepper-with-more-than-32-bytes";
const email = "analyst@example.com";
const request = {
  auth0: {
    client: {
      async getSession() {
        return { user: { sub: "github|verified-user", email, email_verified: true } };
      },
    },
  },
};
const deniedRequest = {
  auth0: { client: { async getSession() { return { user: { sub: "github|verified-user", email, email_verified: false } }; } } },
};
const context = {
  actorId: userId,
  workspaceId,
  role: "owner",
  requestId: "request-owner-001",
};
const resolver = async ({ workspaceId: requestedWorkspace, action }) => ({
  ok: requestedWorkspace === workspaceId && action === "membership.invite",
  status: 403,
  context,
});

function fakePool({ acceptResult = [{ workspace_id: workspaceId, assigned_role: "reviewer" }] } = {}) {
  const calls = [];
  const pool = {
    calls,
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.startsWith("SELECT identity.user_id")) return { rows: [{ user_id: userId }] };
      throw new Error("Unexpected pool query: " + sql);
    },
    async connect() {
      return {
        async query(sql, values = []) {
          calls.push({ sql, values });
          if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return { rows: [] };
          if (sql.startsWith("SELECT set_config")) return { rows: [] };
          if (sql.startsWith("UPDATE casefile_workspace_invitations SET status = 'expired'")) return { rows: [] };
          if (sql.startsWith("INSERT INTO casefile_workspace_invitations")) {
        if (options.duplicateInsert) { const error = new Error("duplicate invitation"); error.code = "23505"; throw error; }
        return { rows: [] };
      }
          if (sql.startsWith("INSERT INTO casefile_audit_events")) return { rows: [] };
          if (sql.startsWith("UPDATE casefile_workspace_invitations SET status = 'delivery_failed'")) return { rows: [] };
          if (sql.startsWith("SELECT workspace_id, assigned_role FROM casefile_accept_workspace_invitation")) {
            return { rows: acceptResult };
          }
          throw new Error("Unexpected client query: " + sql);
        },
        release() {},
      };
    },
  };
  return pool;
}

test("creates a short-lived invitation with hashed token and keyed email digest, then sends a fixed-host link", async () => {
  const pool = fakePool();
  let delivered;
  const service = createWorkspaceInvitationService({
    pool,
    resolveWorkspaceRequest: resolver,
    emailPepper: pepper,
    appBaseUrl: "https://private.casefile.example",
    deliverInvitation: async (message) => { delivered = message; },
    clock: () => now,
  });
  const result = await service.invite({ request, workspaceId, email: " Analyst@Example.com ", role: "reviewer" });
  assert.equal(result.role, "reviewer");
  assert.equal(result.expiresAt.getTime() - now.getTime(), 72 * 60 * 60 * 1000);
  assert.equal(delivered.to, email);
  assert.match(delivered.acceptUrl, /^https:\/\/private\.casefile\.example\/invite\/accept\?token=[A-Za-z0-9_-]{43}$/);
  assert.equal(delivered.role, "reviewer");
  const insert = pool.calls.find((call) => call.sql.startsWith("INSERT INTO casefile_workspace_invitations"));
  assert.equal(insert.values[2], createHmac("sha256", pepper).update(email).digest("hex"));
  assert.match(insert.values[3], /^[a-f0-9]{64}$/);
  assert.notEqual(insert.values[3], new URL(delivered.acceptUrl).searchParams.get("token"));
  assert.ok(pool.calls.some((call) => call.sql.startsWith("INSERT INTO casefile_audit_events")));
  assert.equal(JSON.stringify(result).includes("token"), false);
});

test("rejects ownership grants and refuses invitations when workspace authorization fails", async () => {
  const pool = fakePool();
  const service = createWorkspaceInvitationService({
    pool, resolveWorkspaceRequest: resolver, emailPepper: pepper,
    appBaseUrl: "https://private.casefile.example", deliverInvitation: async () => {},
    clock: () => now,
  });
  await assert.rejects(service.invite({ request, workspaceId, email, role: "owner" }), /cannot be granted by invitation/);
  const denied = createWorkspaceInvitationService({
    pool, resolveWorkspaceRequest: async () => ({ ok: false, status: 403 }),
    emailPepper: pepper, appBaseUrl: "https://private.casefile.example", deliverInvitation: async () => {},
    clock: () => now,
  });
  await assert.rejects(denied.invite({ request, workspaceId, email, role: "reader" }), /cannot invite/);
  assert.equal(pool.calls.some((call) => call.sql.startsWith("INSERT INTO casefile_workspace_invitations")), false);
});

test("never returns an invitation token and marks delivery failures without creating membership", async () => {
  const pool = fakePool();
  const service = createWorkspaceInvitationService({
    pool, resolveWorkspaceRequest: resolver, emailPepper: pepper,
    appBaseUrl: "https://private.casefile.example",
    deliverInvitation: async () => { throw new Error("provider unavailable"); },
    clock: () => now,
  });
  await assert.rejects(
    service.invite({ request, workspaceId, email, role: "reader" }),
    (error) => error.code === "INVITATION_DELIVERY_FAILED",
  );
  assert.ok(pool.calls.some((call) => call.sql.startsWith("UPDATE casefile_workspace_invitations SET status = 'delivery_failed'")));
  assert.equal(pool.calls.some((call) => call.sql.startsWith("SELECT workspace_id, assigned_role FROM casefile_accept_workspace_invitation")), false);
});

test("accepts only with verified matching email and maps the active session to an internal user", async () => {
  const pool = fakePool();
  const service = createWorkspaceInvitationService({
    pool, resolveWorkspaceRequest: resolver, emailPepper: pepper,
    appBaseUrl: "https://private.casefile.example", deliverInvitation: async () => {},
    clock: () => now,
  });
  const token = "a".repeat(43);
  const result = await service.accept({ request, token });
  assert.deepEqual(result, { workspaceId, role: "reviewer" });
  const call = pool.calls.find((entry) => entry.sql.startsWith("SELECT workspace_id, assigned_role FROM casefile_accept_workspace_invitation"));
  assert.match(call.values[0], /^[a-f0-9]{64}$/);
  assert.equal(call.values[1], createHmac("sha256", pepper).update(email).digest("hex"));
  assert.equal(call.values[2], userId);
  assert.equal(call.values[3].length > 0, true);
});

test("rejects unverified email, malformed tokens and invalid internal identities", async () => {
  const pool = fakePool();
  const service = createWorkspaceInvitationService({
    pool, resolveWorkspaceRequest: resolver, emailPepper: pepper,
    appBaseUrl: "https://private.casefile.example", deliverInvitation: async () => {},
    clock: () => now,
  });
  await assert.rejects(service.accept({ request: deniedRequest, token: "a".repeat(43) }), (error) => error.code === "VERIFIED_EMAIL_REQUIRED");
  await assert.rejects(service.accept({ request, token: "bad" }), (error) => error.code === "INVALID_INVITATION");
  assert.equal(pool.calls.some((call) => call.sql.startsWith("SELECT workspace_id, assigned_role FROM casefile_accept_workspace_invitation")), false);
});

test("requires a delivery adapter and strong email hashing secret before enabling invitations", () => {
  const options = {
    pool: fakePool(), resolveWorkspaceRequest: resolver, emailPepper: "short",
    appBaseUrl: "https://private.casefile.example", deliverInvitation: async () => {},
  };
  assert.throws(() => createWorkspaceInvitationService(options), /32-byte minimum/);
  assert.throws(() => createWorkspaceInvitationService({
    ...options, emailPepper: pepper, deliverInvitation: null,
  }), /delivery adapter/);
});

test("returns a safe conflict when a pending invitation already exists", async () => {
  const pool = fakePool({ duplicateInsert: true });
  const service = createWorkspaceInvitationService({
    pool, resolveWorkspaceRequest: resolver, emailPepper: pepper,
    appBaseUrl: "https://private.casefile.example", deliverInvitation: async () => {},
    clock: () => now,
  });
  await assert.rejects(
    service.invite({ request, workspaceId, email, role: "reader" }),
    (error) => error.code === "INVITATION_ALREADY_PENDING",
  );
  assert.equal(pool.calls.some((call) => call.sql.startsWith("INSERT INTO casefile_audit_events")), false);
});
