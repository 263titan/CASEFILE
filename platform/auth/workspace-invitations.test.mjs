import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createWorkspaceInvitationService } from "./workspace-invitations.mjs";

const now = new Date("2026-12-28T12:00:00.000Z");
const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const inviteeId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const workspaceId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const invitationId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const base = "https://private.casefile.example";
const token = "a".repeat(43);
const cookieToken = "b".repeat(43);
const request = {
  auth0: { client: { getSession: async () => ({
    user: { sub: "auth0|invitee", email: "invitee@example.org", email_verified: true },
  }) } },
};

function fakePool(options = {}) {
  const poolCalls = [];
  const clientCalls = [];
  const insertedInvitations = [];
  const insertedSessions = [];
  const pool = {
    poolCalls,
    clientCalls,
    insertedInvitations,
    insertedSessions,
    async query(sql, values = []) {
      poolCalls.push({ sql, values });
      if (sql.startsWith("SELECT identity.user_id FROM casefile_user_identities")) {
        return { rows: [{ user_id: inviteeId }] };
      }
      if (sql.startsWith("SELECT casefile_exchange_workspace_invitation")) return { rows: [{ exchanged: true }] };
      if (sql.startsWith("SELECT casefile_prune_workspace_invitations")) return { rows: [{ pruned: 3 }] };
      if (sql.startsWith("SELECT * FROM casefile_preview_workspace_invitation")) {
        return { rows: options.previewRows ?? [{
          email_normalized: "invitee@example.org",
          role: "reader",
          expires_at: new Date(now.getTime() + 86_400_000),
          workspace_name: "Private research",
        }] };
      }
      if (sql.startsWith("WITH expired AS (SELECT id FROM casefile_workspace_invitations")) {
        return { rows: [{ id: invitationId }], rowCount: 1 };
      }
      if (sql.startsWith("DELETE FROM casefile_workspace_invitation_sessions")) return { rows: [], rowCount: 2 };
      throw new Error("Unexpected pool query: " + sql);
    },
    async connect() {
      return {
        async query(sql, values = []) {
          clientCalls.push({ sql, values });
          if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return { rows: [] };
          if (sql.startsWith("SELECT set_config")
            || sql.startsWith("SELECT pg_advisory_xact_lock")
            || sql.startsWith("UPDATE casefile_user_identities SET email")) return { rows: [] };
          if (sql.startsWith("SELECT mapping.user_id, users.disabled_at")) {
            return { rows: [{ user_id: inviteeId, disabled_at: null }] };
          }
          if (sql.startsWith("SELECT workspace_id, user_id, role, status FROM casefile_workspace_memberships")) {
            return { rows: options.membershipRows ?? [{
              workspace_id: workspaceId,
              user_id: ownerId,
              role: options.actorRole ?? "owner",
              status: "active",
            }] };
          }
          if (sql.startsWith("SELECT name FROM casefile_workspaces")) {
            return { rows: [{ name: "Private research" }] };
          }
          if (sql.startsWith("UPDATE casefile_workspace_invitations SET status = 'expired'")) return { rows: [] };
          if (sql.startsWith("INSERT INTO casefile_workspace_invitations")) {
            if (options.duplicateInvitation) {
              const conflict = new Error("duplicate pending invitation");
              conflict.code = "23505";
              throw conflict;
            }
            insertedInvitations.push(values);
            return { rows: [] };
          }
          if (sql.startsWith("INSERT INTO casefile_workspace_invitation_sessions")) {
            insertedSessions.push(values);
            return { rows: [] };
          }
          if (sql.startsWith("SELECT id FROM casefile_workspace_invitations")) {
            return { rows: [{ id: invitationId }] };
          }
          if (sql.startsWith("INSERT INTO casefile_audit_events")) return { rows: [] };
          if (sql.startsWith("SELECT casefile_accept_workspace_invitation")) {
            return { rows: [{ workspace_id: workspaceId }] };
          }
          if (sql.startsWith("UPDATE casefile_workspace_invitations SET status = 'revoked'")) {
            return { rows: [{ email_normalized: "invitee@example.org", role: "reader" }] };
          }
          throw new Error("Unexpected client query: " + sql);
        },
        release() {},
      };
    },
  };
  return pool;
}

function resolver(role = "owner") {
  return async ({ workspaceId: requestedWorkspaceId, action }) => ({
    ok: true,
    context: {
      actorId: ownerId,
      workspaceId: requestedWorkspaceId,
      role,
      action,
    },
  });
}

function service(pool, role = "owner") {
  return createWorkspaceInvitationService({
    pool,
    resolveWorkspaceRequest: resolver(role),
    appBaseUrl: base,
    clock: () => now,
  });
}

test("creates an invitation only after trusted membership and role authorization", async () => {
  const pool = fakePool();
  const result = await service(pool).create({
    request,
    workspaceId,
    email: " Invitee@Example.org ",
    role: "reader",
  });
  assert.equal(result.workspaceName, "Private research");
  assert.equal(result.email, "invitee@example.org");
  assert.equal(result.role, "reader");
  assert.match(result.inviteUrl, /^https:\/\/private\.casefile\.example\/invitations\/accept\?token=/);
  const inserted = pool.insertedInvitations[0];
  assert.equal(inserted[2], "invitee@example.org");
  assert.equal(inserted[3], "reader");
  assert.equal(inserted[4].length, 64);
  assert.notEqual(inserted[4], new URL(result.inviteUrl).searchParams.get("token"));
  assert.equal(inserted[5], ownerId);
});

test("rejects owner grants and administrator self-escalation", async () => {
  const pool = fakePool({ actorRole: "administrator" });
  const adminService = service(pool, "administrator");
  await assert.rejects(adminService.create({ request, workspaceId, email: "x@example.org", role: "administrator" }), /cannot assign/);
  await assert.rejects(service(pool).create({ request, workspaceId, email: "x@example.org", role: "owner" }), /cannot grant ownership/);
  assert.equal(pool.insertedInvitations.length, 0);
});

test("maps duplicate pending invitations to a conflict", async () => {
  const pool = fakePool({ duplicateInvitation: true });
  await assert.rejects(
    service(pool).create({ request, workspaceId, email: "invitee@example.org", role: "reader" }),
    /already exists/,
  );
});

test("exchanges the bearer invitation token for a short-lived hashed browser cookie", async () => {
  const pool = fakePool();
  const cookie = await service(pool).exchangeToken({ token });
  assert.equal(cookie.length, 43);
  const exchange = pool.poolCalls.find((call) => call.sql.startsWith("SELECT casefile_exchange_workspace_invitation"));
  assert.ok(exchange);
  assert.equal(exchange.values[0], createHash("sha256").update(token).digest("hex"));
  assert.equal(exchange.values[1], createHash("sha256").update(cookie).digest("hex"));
  assert.notEqual(exchange.values[1], cookie);
  assert.equal(exchange.values[4].getTime() - exchange.values[3].getTime(), 10 * 60 * 1000);
  await assert.rejects(service(pool).exchangeToken({ token: "invalid" }), /invalid or expired/);
});

test("previews the invitation without granting membership and binds it to a verified email", async () => {
  const pool = fakePool();
  const preview = await service(pool).preview({ request, cookieToken });
  assert.equal(preview.workspaceName, "Private research");
  assert.equal(preview.role, "reader");
  assert.equal(preview.emailMatches, true);
  const otherRequest = {
    auth0: { client: { getSession: async () => ({
      user: { sub: "auth0|other", email: "other@example.org", email_verified: true },
    }) } },
  };
  const mismatch = await service(pool).preview({ request: otherRequest, cookieToken });
  assert.equal(mismatch.emailMatches, false);
  const unverifiedRequest = {
    auth0: { client: { getSession: async () => ({
      user: { sub: "auth0|unverified", email: "invitee@example.org", email_verified: false },
    }) } },
  };
  const unverified = await service(pool).preview({ request: unverifiedRequest, cookieToken });
  assert.equal(unverified.emailVerified, false);
  assert.equal(unverified.emailMatches, false);
});

test("accepts only with a verified matching email and delegates membership insertion atomically", async () => {
  const pool = fakePool();
  const result = await service(pool).accept({ request, cookieToken });
  assert.deepEqual(result, { workspaceId });
  const call = pool.clientCalls.find((entry) => entry.sql.startsWith("SELECT casefile_accept_workspace_invitation"));
  assert.ok(call);
  assert.equal(call.values[0], createHash("sha256").update(cookieToken).digest("hex"));
  assert.equal(call.values[1], inviteeId);
  assert.equal(call.values[2], "invitee@example.org");
  const unverifiedRequest = {
    auth0: { client: { getSession: async () => ({
      user: { sub: "auth0|unverified", email: "invitee@example.org", email_verified: false },
    }) } },
  };
  await assert.rejects(service(pool).accept({ request: unverifiedRequest, cookieToken }), /verified email/);
});

test("revokes only pending invitations through an authorized workspace membership", async () => {
  const pool = fakePool();
  const result = await service(pool).revoke({ request, workspaceId, invitationId });
  assert.deepEqual(result, { revoked: true });
  assert.ok(pool.clientCalls.some((entry) => entry.sql.startsWith("UPDATE casefile_workspace_invitations SET status = 'revoked'")));
});

test("prunes expired invitations and temporary invitation sessions in bounded batches", async () => {
  const pool = fakePool();
  const result = await service(pool).pruneExpired(100);
  assert.equal(result, 3);
  assert.ok(pool.poolCalls.some((call) => call.sql.startsWith("SELECT casefile_prune_workspace_invitations")));
  await assert.rejects(service(pool).pruneExpired(0), /cleanup limit/);
});

test("normalizes invitation email consistently and rejects malformed addresses", async () => {
  const { normalizeInvitationEmail } = await import("./workspace-invitations.mjs");
  assert.equal(normalizeInvitationEmail("  Person+case@Example.org "), "person+case@example.org");
  assert.throws(() => normalizeInvitationEmail("not-an-email"), /valid invitation email/);
});
