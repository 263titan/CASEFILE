import { randomUUID } from "node:crypto";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export async function resolveInternalUser(request, pool) {
  const session = await request?.auth0?.client?.getSession();
  const subject = session?.user?.sub;
  if (typeof subject !== "string" || !subject.trim() || subject.length > 255) {
    throw fail("UNAUTHENTICATED", "A verified identity session is required");
  }
  const result = await pool.query(
    "SELECT identity.user_id FROM casefile_user_identities AS identity " +
    "JOIN casefile_users AS users ON users.id = identity.user_id " +
    "WHERE identity.subject = $1 AND users.disabled_at IS NULL ORDER BY identity.created_at ASC LIMIT 2",
    [subject],
  );
  if (result.rows.length !== 1 || !UUID.test(result.rows[0].user_id)) {
    throw fail("UNAUTHENTICATED", "The CASEFILE identity is not active");
  }
  return result.rows[0].user_id;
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

/**
 * Lists only active memberships for the authenticated internal user.
 * It never searches by email and never infers access from authentication.
 */
export async function listUserWorkspaces({ request, pool } = {}) {
  if (!pool || typeof pool.query !== "function" || typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool is required");
  }
  const userId = await resolveInternalUser(request, pool);
  return withActor(pool, userId, async (client) => {
    const result = await client.query(
      "SELECT workspace.id, workspace.name, workspace.kind, workspace.created_at, " +
      "membership.role FROM casefile_workspace_memberships AS membership " +
      "JOIN casefile_workspaces AS workspace ON workspace.id = membership.workspace_id " +
      "WHERE membership.user_id = $1::uuid AND membership.status = 'active' " +
      "ORDER BY workspace.created_at ASC, workspace.id ASC",
      [userId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      role: row.role,
      createdAt: row.created_at,
    }));
  });
}

/**
 * Explicitly creates one private individual workspace and its owner membership
 * in a single transaction. This is never called automatically during login.
 */
export async function createPrivateWorkspace({ request, pool, name } = {}) {
  if (!pool || typeof pool.query !== "function" || typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool is required");
  }
  if (typeof name !== "string" || name.trim().length < 1 || name.trim().length > 120) {
    throw fail("INVALID_WORKSPACE_NAME", "Workspace name must contain 1 to 120 characters");
  }
  const userId = await resolveInternalUser(request, pool);
  const workspaceId = randomUUID();
  const membershipId = randomUUID();
  const auditId = randomUUID();
  const requestId = randomUUID();
  const createdAt = new Date().toISOString();

  return withActor(pool, userId, async (client) => {
    const workspace = await client.query(
      "INSERT INTO casefile_workspaces (id, name, kind, owner_id) " +
      "VALUES ($1::uuid, $2, 'individual', $3::uuid) " +
      "RETURNING id, name, kind, created_at",
      [workspaceId, name.trim(), userId],
    );
    await client.query(
      "INSERT INTO casefile_workspace_memberships " +
      "(id, workspace_id, user_id, role, status, invited_by, accepted_at) " +
      "VALUES ($1::uuid, $2::uuid, $3::uuid, 'owner', 'active', $3::uuid, $4::timestamptz)",
      [membershipId, workspaceId, userId, createdAt],
    );
    await client.query(
      "INSERT INTO casefile_audit_events " +
      "(id, workspace_id, actor_id, action, resource_type, resource_id, occurred_at, request_id, summary, metadata) " +
      "VALUES ($1::uuid, $2::uuid, $3::uuid, 'workspace.create', 'workspace', $2, $4::timestamptz, $5, $6, $7::jsonb)",
      [auditId, workspaceId, userId, createdAt, requestId, "Created a private individual workspace", JSON.stringify({ kind: "individual" })],
    );
    const row = workspace.rows[0];
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      role: "owner",
      createdAt: row.created_at,
    };
  });
}

/**
 * Returns workspace metadata only after the same server-side identity and
 * active-membership policy used by private investigation APIs has authorized
 * workspace.read for the exact requested tenant.
 */
export async function getWorkspaceSummary({ request, pool, workspaceId, resolveWorkspaceRequest } = {}) {
  if (!pool || typeof pool.query !== "function" || typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool is required");
  }
  if (typeof resolveWorkspaceRequest !== "function") {
    throw new TypeError("The trusted workspace request resolver is required");
  }
  const decision = await resolveWorkspaceRequest({
    request,
    workspaceId,
    action: "workspace.read",
  });
  if (!decision.ok) return decision;

  const workspace = await withActor(pool, decision.context.actorId, async (client) => {
    const result = await client.query(
      "SELECT id, name, kind, created_at FROM casefile_workspaces WHERE id = $1::uuid LIMIT 1",
      [workspaceId],
    );
    if (!result.rows.length) return null;
    const row = result.rows[0];
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      createdAt: row.created_at,
      role: decision.context.role,
    };
  });
  return workspace
    ? { ok: true, workspace }
    : { ok: false, status: 404, error: "workspace_not_found" };
}
