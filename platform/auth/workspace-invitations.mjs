import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { authorizeRoleAssignment } from "../security/authorization.mjs";
import { resolveInternalUser } from "./workspace-service.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const INVITABLE_ROLES = new Set(["administrator", "investigator", "editor", "reviewer", "reader"]);
const INVITATION_LIFETIME_MS = 72 * 60 * 60 * 1000;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizeEmail(value) {
  if (typeof value !== "string" || value.length > 320) {
    throw fail("INVALID_INVITATION_EMAIL", "Enter a valid email address");
  }
  const email = value.trim().normalize("NFKC").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) {
    throw fail("INVALID_INVITATION_EMAIL", "Enter a valid email address");
  }
  return email;
}

function requirePool(pool) {
  if (!pool || typeof pool.query !== "function" || typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool is required");
  }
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
  } catch (error) {
    if (began) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function verifiedSession(request) {
  const session = await request?.auth0?.client?.getSession();
  {
    if (typeof session?.user?.sub !== "string" || !session.user.sub.trim()) {
      throw fail("UNAUTHENTICATED", "A verified CASEFILE session is required");
    }
    return session;
  }
}

export function createWorkspaceInvitationService({
  pool,
  resolveWorkspaceRequest,
  emailPepper,
  appBaseUrl,
  deliverInvitation,
  clock = () => new Date(),
} = {}) {
  requirePool(pool);
  if (typeof resolveWorkspaceRequest !== "function") {
    throw new TypeError("The trusted workspace request resolver is required");
  }
  if (typeof emailPepper !== "string" || Buffer.byteLength(emailPepper) < 32) {
    throw new TypeError("A 32-byte minimum invitation email HMAC secret is required");
  }
  const base = new URL(appBaseUrl);
  if (base.protocol !== "https:" && base.hostname !== "localhost") {
    throw new TypeError("Invitation URLs require HTTPS");
  }
  if (typeof deliverInvitation !== "function") {
    throw new TypeError("A trusted invitation delivery adapter is required");
  }

  const emailDigest = (email) => createHmac("sha256", emailPepper).update(email).digest("hex");
  const tokenDigest = (token) => createHash("sha256").update(token).digest("hex");

  return Object.freeze({
    async invite({ request, workspaceId, email, role } = {}) {
      if (typeof workspaceId !== "string" || !UUID.test(workspaceId)) {
        throw fail("INVALID_WORKSPACE", "A valid workspace is required");
      }
      if (!INVITABLE_ROLES.has(role)) {
        throw fail("INVALID_INVITATION_ROLE", "This workspace role cannot be granted by invitation");
      }
      const normalizedEmail = normalizeEmail(email);
      const decision = await resolveWorkspaceRequest({
        request,
        workspaceId,
        action: "membership.invite",
      });
      if (!decision.ok) throw fail(decision.status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN", "You cannot invite members to this workspace");
      const context = decision.context;
      const membership = {
        workspaceId: context.workspaceId,
        userId: context.actorId,
        role: context.role,
        status: "active",
      };
      const roleDecision = authorizeRoleAssignment({
        actor: { authenticated: true, userId: context.actorId },
        membership,
        workspaceId,
        targetRole: role,
      });
      if (!roleDecision.allowed) throw fail("FORBIDDEN", "You cannot assign this workspace role");

      const token = randomBytes(32).toString("base64url");
      const invitationId = randomUUID();
      const requestId = context.requestId || randomUUID();
      const now = clock();
      const expiresAt = new Date(now.getTime() + INVITATION_LIFETIME_MS);
      const inviteeEmailHash = emailDigest(normalizedEmail);
      try {
        await withActor(pool, context.actorId, async (client) => {
        await client.query(
          "UPDATE casefile_workspace_invitations SET status = 'expired', updated_at = $3 " +
          "WHERE workspace_id = $1::uuid AND invitee_email_hash = $2 AND status = 'pending' AND expires_at <= $3",
          [workspaceId, inviteeEmailHash, now],
        );
        await client.query(
          "INSERT INTO casefile_workspace_invitations " +
          "(id, workspace_id, invitee_email_hash, token_hash, role, status, invited_by, expires_at, created_at, updated_at, request_id) " +
          "VALUES ($1::uuid, $2::uuid, $3, $4, $5, 'pending', $6::uuid, $7, $8, $8, $9)",
          [invitationId, workspaceId, inviteeEmailHash, tokenDigest(token), role, context.actorId, expiresAt, now, requestId],
        );
        await client.query(
          "INSERT INTO casefile_audit_events " +
          "(id, workspace_id, actor_id, action, resource_type, resource_id, occurred_at, request_id, summary, metadata) " +
          "VALUES ($1::uuid, $2::uuid, $3::uuid, 'membership.invitation.create', 'workspace_invitation', $4, $5, $6, $7, $8::jsonb)",
          [
            randomUUID(), workspaceId, context.actorId, invitationId, now, requestId,
            "Created a workspace invitation",
            JSON.stringify({ role }),
          ],
        );
        });
      } catch (error) {
        if (error?.code === "23505") {
          throw fail("INVITATION_ALREADY_PENDING", "A pending invitation already exists for this address");
        }
        throw error;
      }

      const acceptUrl = new URL("/invite/accept?token=" + encodeURIComponent(token), base).href;
      try {
        await deliverInvitation({
          to: normalizedEmail,
          acceptUrl,
          workspaceId,
          role,
          expiresAt,
          requestId,
        });
      } catch {
        await withActor(pool, context.actorId, async (client) => {
          await client.query(
            "UPDATE casefile_workspace_invitations SET status = 'delivery_failed', updated_at = $2 " +
            "WHERE id = $1::uuid AND status = 'pending'",
            [invitationId, clock()],
          );
        });
        throw fail("INVITATION_DELIVERY_FAILED", "The invitation could not be delivered. No membership was created.");
      }
      return Object.freeze({ id: invitationId, role, expiresAt });
    },

    async accept({ request, token } = {}) {
      if (typeof token !== "string" || !TOKEN.test(token)) {
        throw fail("INVALID_INVITATION", "This invitation is invalid or expired");
      }
      const session = await verifiedSession(request);
      const email = session.user.email;
      if (session.user.email_verified !== true || typeof email !== "string") {
        throw fail("VERIFIED_EMAIL_REQUIRED", "Verify the invited email address before accepting this invitation");
      }
      const userId = await resolveInternalUser(request, pool);
      const normalizedEmail = normalizeEmail(email);
      const requestId = randomUUID();
      try {
        return await withActor(pool, userId, async (client) => {
          const result = await client.query(
            "SELECT workspace_id, assigned_role FROM casefile_accept_workspace_invitation($1::char(64), $2::char(64), $3::uuid, $4)",
            [tokenDigest(token), emailDigest(normalizedEmail), userId, requestId],
          );
          if (result.rows.length !== 1 || !UUID.test(result.rows[0].workspace_id)) {
            throw fail("INVALID_INVITATION", "This invitation is invalid or expired");
          }
          return Object.freeze({
            workspaceId: result.rows[0].workspace_id,
            role: result.rows[0].assigned_role,
          });
        });
      } catch (error) {
        if (["23505", "P0002", "22023"].includes(error?.code)) {
          throw fail("INVALID_INVITATION", "This invitation is invalid, expired, or already used");
        }
        throw error;
      }
    },
  });
}
