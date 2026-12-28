import { createHash, randomBytes, randomUUID } from "node:crypto";
import { authorizeRoleAssignment } from "../security/authorization.mjs";
import { resolveInternalUser } from "./workspace-service.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const INVITABLE_ROLES = new Set(["administrator", "investigator", "editor", "reviewer", "reader"]);
const INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const INVITATION_SESSION_MS = 10 * 60 * 1000;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function normalizeInvitationEmail(value) {
  if (typeof value !== "string") throw fail("INVALID_INVITATION_EMAIL", "Enter a valid invitation email address");
  const email = value.normalize("NFKC").trim().toLowerCase();
  if (email.length < 3 || email.length > 254
    || /[\u0000-\u0020\u007f]/.test(email)
    || !/^[^@]+@[^@.]+(?:\.[^@.]+)+$/.test(email)) {
    throw fail("INVALID_INVITATION_EMAIL", "Enter a valid invitation email address");
  }
  return email;
}

function tokenHash(token) {
  if (typeof token !== "string" || !TOKEN.test(token)) {
    throw fail("INVALID_INVITATION_TOKEN", "Workspace invitation is invalid or expired");
  }
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function authorizedContext(result, workspaceId) {
  if (!result?.ok || !result.context || result.context.workspaceId !== workspaceId) {
    throw fail("WORKSPACE_INVITATION_FORBIDDEN", "You are not authorized to invite members to this workspace");
  }
  return result.context;
}

function actorFor(context) {
  return { authenticated: true, userId: context.actorId };
}

function membershipFor(context) {
  return {
    workspaceId: context.workspaceId,
    userId: context.actorId,
    role: context.role,
    status: "active",
  };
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


export function createWorkspaceInvitationService({
  pool,
  resolveWorkspaceRequest,
  appBaseUrl,
  clock = () => new Date(),
} = {}) {
  if (!pool || typeof pool.query !== "function" || typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool is required");
  }
  if (typeof resolveWorkspaceRequest !== "function") {
    throw new TypeError("A trusted workspace request resolver is required");
  }
  const base = new URL(appBaseUrl);
  if (base.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)) {
    throw new TypeError("Workspace invitations require an HTTPS application origin");
  }

  return Object.freeze({
    async create({ request, workspaceId, email, role } = {}) {
      if (typeof workspaceId !== "string" || !UUID.test(workspaceId)) {
        throw fail("INVALID_WORKSPACE", "Workspace identifier is invalid");
      }
      if (!INVITABLE_ROLES.has(role)) {
        throw fail("INVALID_INVITATION_ROLE", "Workspace invitations cannot grant ownership or unknown roles");
      }
      const normalizedEmail = normalizeInvitationEmail(email);
      const resolved = await resolveWorkspaceRequest({
        request,
        workspaceId,
        action: "membership.invite",
      });
      const context = authorizedContext(resolved, workspaceId);
      const decision = authorizeRoleAssignment({
        actor: actorFor(context),
        membership: membershipFor(context),
        workspaceId,
        targetRole: role,
      });
      if (!decision.allowed) {
        throw fail("WORKSPACE_INVITATION_FORBIDDEN", "Your workspace role cannot assign this invitation role");
      }

      const invitationId = randomUUID();
      const requestId = randomUUID();
      const token = randomBytes(32).toString("base64url");
      const hash = tokenHash(token);
      const now = clock();
      const expiresAt = new Date(now.getTime() + INVITATION_LIFETIME_MS);

      let workspaceName;
      try {
        await withActor(pool, context.actorId, async (client) => {
          const membership = await client.query(
            "SELECT workspace_id, user_id, role, status FROM casefile_workspace_memberships " +
            "WHERE workspace_id = $1::uuid AND user_id = $2::uuid AND status = 'active' FOR UPDATE",
            [workspaceId, context.actorId],
          );
          if (membership.rows.length !== 1) {
            throw fail("WORKSPACE_INVITATION_FORBIDDEN", "Active workspace membership is required");
          }
          const currentMembership = membership.rows[0];
          const currentDecision = authorizeRoleAssignment({
            actor: { authenticated: true, userId: context.actorId },
            membership: {
              workspaceId: currentMembership.workspace_id,
              userId: currentMembership.user_id,
              role: currentMembership.role,
              status: currentMembership.status,
            },
            workspaceId,
            targetRole: role,
          });
          if (!currentDecision.allowed) {
            throw fail("WORKSPACE_INVITATION_FORBIDDEN", "Your workspace role cannot assign this invitation role");
          }

          const workspace = await client.query(
            "SELECT name FROM casefile_workspaces WHERE id = $1::uuid LIMIT 1",
            [workspaceId],
          );
          if (!workspace.rows.length) throw fail("INVALID_WORKSPACE", "Workspace does not exist");
          workspaceName = workspace.rows[0].name;

          await client.query(
            "UPDATE casefile_workspace_invitations SET status = 'expired' " +
            "WHERE workspace_id = $1::uuid AND email_normalized = $2 AND status = 'pending' AND expires_at <= $3",
            [workspaceId, normalizedEmail, now],
          );
          await client.query(
            "INSERT INTO casefile_workspace_invitations " +
            "(id, workspace_id, email_normalized, role, token_hash, status, invited_by, created_at, expires_at, request_id) " +
            "VALUES ($1::uuid, $2::uuid, $3, $4, $5, 'pending', $6::uuid, $7, $8, $9)",
            [invitationId, workspaceId, normalizedEmail, role, hash, context.actorId, now, expiresAt, requestId],
          );
          await client.query(
            "INSERT INTO casefile_audit_events " +
            "(id, workspace_id, actor_id, action, resource_type, resource_id, occurred_at, request_id, summary, metadata) " +
            "VALUES ($1::uuid, $2::uuid, $3::uuid, 'workspace.invitation.create', 'invitation', $4, $5, $6, $7, $8::jsonb)",
            [
              randomUUID(), workspaceId, context.actorId, invitationId,
              now, requestId, "Workspace invitation created",
              JSON.stringify({ email: normalizedEmail, role, expiresAt: expiresAt.toISOString() }),
            ],
          );
        });
      } catch (cause) {
        if (cause?.code === "23505") {
          throw fail("INVITATION_ALREADY_PENDING", "A pending invitation already exists for this email in this workspace");
        }
        throw cause;
      }

      const inviteUrl = new URL("/invitations/accept?token=" + encodeURIComponent(token), base).href;
      return Object.freeze({
        id: invitationId,
        workspaceId,
        workspaceName,
        email: normalizedEmail,
        role,
        expiresAt,
        inviteUrl,
      });
    },

    async exchangeToken({ token } = {}) {
      const invitationHash = tokenHash(token);
      const cookieToken = randomBytes(32).toString("base64url");
      const sessionHash = tokenHash(cookieToken);
      const sessionId = randomUUID();
      const now = clock();
      const expiresAt = new Date(now.getTime() + INVITATION_SESSION_MS);
      let result;
      try {
        result = await pool.query(
          "SELECT casefile_exchange_workspace_invitation($1, $2, $3::uuid, $4, $5) AS exchanged",
          [invitationHash, sessionHash, sessionId, now, expiresAt],
        );
      } catch (cause) {
        if (cause?.code === "22023") {
          throw fail("INVALID_INVITATION_TOKEN", "Workspace invitation is invalid or expired");
        }
        throw cause;
      }
      if (result.rows[0]?.exchanged !== true) {
        throw fail("INVALID_INVITATION_TOKEN", "Workspace invitation is invalid or expired");
      }
      return cookieToken;
    },

    async preview({ request, cookieToken } = {}) {
      const hash = tokenHash(cookieToken);
      const session = await request?.auth0?.client?.getSession();
      const emailVerified = session?.user?.email_verified === true;
      let email = null;
      if (emailVerified) {
        try {
          email = normalizeInvitationEmail(session.user.email);
        } catch {
          email = null;
        }
      }
      const result = await pool.query(
        "SELECT * FROM casefile_preview_workspace_invitation($1)",
        [hash],
      );
      if (!result.rows.length) throw fail("INVALID_INVITATION_TOKEN", "Workspace invitation is invalid or expired");
      const row = result.rows[0];
      return Object.freeze({
        workspaceName: row.workspace_name,
        role: row.role,
        expiresAt: row.expires_at,
        invitedEmail: row.email_normalized,
        emailVerified,
        emailMatches: emailVerified && email === row.email_normalized,
      });
    },

    async accept({ request, cookieToken } = {}) {
      const hash = tokenHash(cookieToken);
      const session = await request?.auth0?.client?.getSession();
      if (session?.user?.email_verified !== true) {
        throw fail("VERIFIED_EMAIL_REQUIRED", "A verified email address is required to accept this invitation");
      }
      const email = normalizeInvitationEmail(session.user.email);
      const userId = await resolveInternalUser(request, pool);
      const membershipId = randomUUID();
      const auditId = randomUUID();
      const requestId = randomUUID();
      let workspaceId;
      try {
        workspaceId = await withActor(pool, userId, async (client) => {
          const result = await client.query(
            "SELECT casefile_accept_workspace_invitation($1, $2::uuid, $3, $4::uuid, $5::uuid, $6) AS workspace_id",
            [hash, userId, email, membershipId, auditId, requestId],
          );
          return result.rows[0]?.workspace_id;
        });
      } catch (cause) {
        if (cause?.code === "22023") {
          throw fail("INVALID_INVITATION_TOKEN", "Workspace invitation is invalid or expired");
        }
        if (cause?.code === "42501") {
          throw fail("INVITATION_ACCEPTANCE_FORBIDDEN", "The authenticated account does not match this invitation");
        }
        if (cause?.code === "23505") {
          throw fail("ALREADY_WORKSPACE_MEMBER", "This account already has a membership in the workspace");
        }
        throw cause;
      }
      if (!UUID.test(workspaceId)) throw fail("INVITATION_ACCEPTANCE_FAILED", "Workspace invitation could not be accepted");
      return Object.freeze({ workspaceId });
    },

    async listForWorkspace({ request, workspaceId } = {}) {
      const resolved = await resolveWorkspaceRequest({
        request,
        workspaceId,
        action: "membership.invite",
      });
      const context = authorizedContext(resolved, workspaceId);
      return withActor(pool, context.actorId, async (client) => {
        const membership = await client.query(
          "SELECT workspace_id, user_id, role, status FROM casefile_workspace_memberships " +
          "WHERE workspace_id = $1::uuid AND user_id = $2::uuid AND status = 'active' FOR UPDATE",
          [workspaceId, context.actorId],
        );
        if (membership.rows.length !== 1) {
          throw fail("WORKSPACE_INVITATION_FORBIDDEN", "Active workspace membership is required");
        }
        const decision = authorizeRoleAssignment({
          actor: { authenticated: true, userId: context.actorId },
          membership: {
            workspaceId: membership.rows[0].workspace_id,
            userId: membership.rows[0].user_id,
            role: membership.rows[0].role,
            status: membership.rows[0].status,
          },
          workspaceId,
          targetRole: "reader",
        });
        if (!decision.allowed) throw fail("WORKSPACE_INVITATION_FORBIDDEN", "Your workspace role cannot view invitations");
        const result = await client.query(
          "SELECT id, email_normalized, role, status, created_at, expires_at " +
          "FROM casefile_workspace_invitations WHERE workspace_id = $1::uuid AND status = 'pending' " +
          "ORDER BY created_at DESC, id ASC",
          [workspaceId],
        );
        return result.rows.map((row) => ({
          id: row.id,
          email: row.email_normalized,
          role: row.role,
          status: row.status,
          createdAt: row.created_at,
          expiresAt: row.expires_at,
        }));
      });
    },

    async revoke({ request, workspaceId, invitationId } = {}) {
      if (typeof invitationId !== "string" || !UUID.test(invitationId)) {
        throw fail("INVALID_INVITATION_ID", "Invitation identifier is invalid");
      }
      const resolved = await resolveWorkspaceRequest({
        request,
        workspaceId,
        action: "membership.invite",
      });
      const context = authorizedContext(resolved, workspaceId);
      return withActor(pool, context.actorId, async (client) => {
        const membership = await client.query(
          "SELECT workspace_id, user_id, role, status FROM casefile_workspace_memberships " +
          "WHERE workspace_id = $1::uuid AND user_id = $2::uuid AND status = 'active' FOR UPDATE",
          [workspaceId, context.actorId],
        );
        if (membership.rows.length !== 1) {
          throw fail("WORKSPACE_INVITATION_FORBIDDEN", "Active workspace membership is required");
        }
        const decision = authorizeRoleAssignment({
          actor: { authenticated: true, userId: context.actorId },
          membership: {
            workspaceId: membership.rows[0].workspace_id,
            userId: membership.rows[0].user_id,
            role: membership.rows[0].role,
            status: membership.rows[0].status,
          },
          workspaceId,
          targetRole: "reader",
        });
        if (!decision.allowed) throw fail("WORKSPACE_INVITATION_FORBIDDEN", "Your workspace role cannot revoke invitations");
        const now = clock();
        const revoked = await client.query(
          "UPDATE casefile_workspace_invitations SET status = 'revoked', revoked_at = $3 " +
          "WHERE id = $1::uuid AND workspace_id = $2::uuid AND status = 'pending' RETURNING email_normalized, role",
          [invitationId, workspaceId, now],
        );
        if (!revoked.rows.length) throw fail("INVITATION_NOT_PENDING", "Invitation is no longer pending");
        await client.query(
          "INSERT INTO casefile_audit_events " +
          "(id, workspace_id, actor_id, action, resource_type, resource_id, occurred_at, request_id, summary, metadata) " +
          "VALUES ($1::uuid, $2::uuid, $3::uuid, 'workspace.invitation.revoke', 'invitation', $4, $5, $6, $7, $8::jsonb)",
          [
            randomUUID(), workspaceId, context.actorId, invitationId,
            now, randomUUID(), "Workspace invitation revoked",
            JSON.stringify({ email: revoked.rows[0].email_normalized, role: revoked.rows[0].role }),
          ],
        );
        return Object.freeze({ revoked: true });
      });
    },

    async pruneExpired(limit = 1000) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) {
        throw new TypeError("Workspace invitation cleanup limit is invalid");
      }
      const result = await pool.query(
        "SELECT casefile_prune_workspace_invitations($1, $2) AS pruned",
        [clock(), limit],
      );
      return Number(result.rows[0]?.pruned ?? 0);
    },
  });
}
