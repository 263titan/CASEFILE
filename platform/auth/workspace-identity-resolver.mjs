import { createWorkspaceRequestContext } from "../security/request-context.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Resolve Auth0's verified subject to CASEFILE's internal user UUID, then load
 * the requested workspace membership inside a transaction-local actor scope.
 * Email claims are deliberately never used as identity or membership keys.
 */
export function createAuth0WorkspaceResolver({ pool } = {}) {
  if (!pool || typeof pool.query !== "function" || typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool is required");
  }

  return createWorkspaceRequestContext({
    async verifySession(request) {
      const session = await request?.auth0?.client?.getSession();
      const subject = session?.user?.sub ?? session?.userInfo?.sub;
      if (typeof subject !== "string" || !subject.trim() || subject.length > 255) return null;
      let result;
      try {
        result = await pool.query(
          "SELECT identity.user_id FROM casefile_user_identities AS identity JOIN casefile_users AS users ON users.id = identity.user_id WHERE identity.subject = $1 AND users.disabled_at IS NULL ORDER BY identity.created_at ASC LIMIT 2",
          [subject],
        );
      } catch {
        const error = new Error("CASEFILE identity store is unavailable");
        error.code = "IDENTITY_STORE_UNAVAILABLE";
        throw error;
      }
      // Auth0 subjects are globally unique within the configured tenant. More
      // than one mapping is a data-integrity failure, never an arbitrary pick.
      if (result.rows.length !== 1 || !UUID.test(result.rows[0].user_id)) return null;
      return { userId: result.rows[0].user_id };
    },

    async loadMembership({ userId, workspaceId }) {
      if (!UUID.test(userId) || !UUID.test(workspaceId)) return null;
      const client = await pool.connect();
      let began = false;
      try {
        await client.query("BEGIN");
        began = true;
        await client.query("SELECT set_config('casefile.actor_id', $1, true)", [userId]);
        const result = await client.query(
          "SELECT workspace_id, user_id, role, status " +
          "FROM casefile_workspace_memberships " +
          "WHERE workspace_id = $1::uuid AND user_id = $2::uuid AND status = 'active' LIMIT 1",
          [workspaceId, userId],
        );
        await client.query("COMMIT");
        began = false;
        if (!result.rows.length) return null;
        const row = result.rows[0];
        return {
          workspaceId: row.workspace_id,
          userId: row.user_id,
          role: row.role,
          status: row.status,
        };
      } catch (error) {
        if (began) await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
  });
}
