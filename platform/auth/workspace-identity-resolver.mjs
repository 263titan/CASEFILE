import { ensureAuthenticatedIdentity } from "./identity-provisioning.mjs";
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
      try {
        return { userId: await ensureAuthenticatedIdentity({ request, pool }) };
      } catch (error) {
        if (error?.code === "UNAUTHENTICATED" || error?.code === "IDENTITY_MAPPING_AMBIGUOUS" || error?.code === "IDENTITY_DISABLED") return null;
        throw error;
      }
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
