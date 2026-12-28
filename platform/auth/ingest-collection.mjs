import { readFile, stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { createWorkspaceRequestContext } from "../security/request-context.mjs";
import { createPostgresIntelligenceAdapter } from "../data/postgres-intelligence-adapter.mjs";
import { createIntelligenceRepository } from "../intelligence/repository.mjs";
import { validateIntelligenceSnapshot } from "../intelligence/snapshot.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_SNAPSHOT_BYTES = 25 * 1024 * 1024;

function failure(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function parseArguments(args) {
  const values = new Map();
  for (const argument of args) {
    const match = /^--(snapshot|workspace-id|investigation-id)=(.+)$/.exec(argument);
    if (!match || values.has(match[1])) throw failure("INVALID_ARGUMENTS", "Invalid collection ingestion arguments");
    values.set(match[1], match[2]);
  }
  const snapshotPath = values.get("snapshot");
  const workspaceId = values.get("workspace-id");
  const investigationId = values.get("investigation-id");
  if (!snapshotPath || !UUID.test(workspaceId ?? "")
    || typeof investigationId !== "string" || !investigationId.trim() || investigationId.length > 160) {
    throw failure("INVALID_ARGUMENTS", "Snapshot path, workspace UUID and investigation ID are required");
  }
  return { snapshotPath, workspaceId, investigationId };
}

export function createCollectionIngestionService({ repository, resolveWorkspaceRequest } = {}) {
  if (!repository || typeof repository.ingest !== "function") {
    throw new TypeError("A CASEFILE intelligence repository is required");
  }
  if (typeof resolveWorkspaceRequest !== "function") {
    throw new TypeError("A trusted workspace request resolver is required");
  }

  return async function ingestCollection({ workspaceId, investigationId, snapshot } = {}) {
    if (!UUID.test(workspaceId ?? "") || typeof investigationId !== "string"
      || !investigationId.trim() || investigationId.length > 160) {
      throw failure("INVALID_SCOPE", "A valid workspace and investigation are required");
    }
    validateIntelligenceSnapshot(snapshot);
    const authorization = await resolveWorkspaceRequest({
      request: Object.freeze({ source: "casefile-collection-worker" }),
      workspaceId,
      action: "intelligence.ingest",
    });
    if (!authorization.ok) {
      throw failure(authorization.error === "forbidden" ? "FORBIDDEN" : "INGESTION_AUTHORIZATION_FAILED",
        "Collection worker is not authorized for the target workspace");
    }
    const state = await repository.ingest({
      context: authorization.context,
      investigationId,
      snapshot,
    });
    return Object.freeze({
      workspaceId: state.workspaceId,
      investigationId: state.investigationId,
      revision: state.revision,
      generatedAt: state.snapshot.generatedAt,
      itemCount: state.snapshot.items.length,
      sourceCount: state.snapshot.sources.length,
    });
  };
}

export function createWorkerWorkspaceResolver({ pool, actorId } = {}) {
  if (!UUID.test(actorId ?? "")) throw failure("INVALID_CONFIGURATION", "Collection worker actor ID is invalid");
  return createWorkspaceRequestContext({
    async verifySession() {
      // This is a server-side worker identity, never a browser or HTTP identity.
      return { userId: actorId };
    },
    async loadMembership({ userId, workspaceId }) {
      const client = await pool.connect();
      let began = false;
      try {
        await client.query("BEGIN");
        began = true;
        await client.query("SELECT set_config('casefile.actor_id', $1, true)", [userId]);
        const result = await client.query(
          "SELECT membership.workspace_id, membership.user_id, membership.role, membership.status " +
          "FROM casefile_workspace_memberships AS membership " +
          "JOIN casefile_users AS users ON users.id = membership.user_id " +
          "WHERE membership.workspace_id = $1::uuid AND membership.user_id = $2::uuid " +
          "AND membership.status = 'active' AND users.disabled_at IS NULL LIMIT 1",
          [workspaceId, userId],
        );
        await client.query("COMMIT");
        began = false;
        return result.rows[0] ? {
          workspaceId: result.rows[0].workspace_id,
          userId: result.rows[0].user_id,
          role: result.rows[0].role,
          status: result.rows[0].status,
        } : null;
      } catch (error) {
        if (began) await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
  });
}

async function main() {
  const { snapshotPath, workspaceId, investigationId } = parseArguments(process.argv.slice(2));
  const actorId = process.env.CASEFILE_COLLECTION_ACTOR_ID;
  const databaseUrl = process.env.DATABASE_URL;
  if (typeof databaseUrl !== "string" || !databaseUrl.trim()) {
    throw failure("INVALID_CONFIGURATION", "DATABASE_URL is required");
  }
  const parsedDatabaseUrl = new URL(databaseUrl);
  if (!["postgres:", "postgresql:"].includes(parsedDatabaseUrl.protocol)) {
    throw failure("INVALID_CONFIGURATION", "DATABASE_URL must use PostgreSQL");
  }
  if (parsedDatabaseUrl.hostname !== "localhost" && process.env.PGSSL !== "require") {
    throw failure("INVALID_CONFIGURATION", "PGSSL=require is mandatory outside localhost");
  }
  const metadata = await stat(snapshotPath);
  if (!metadata.isFile() || metadata.size < 1 || metadata.size > MAX_SNAPSHOT_BYTES) {
    throw failure("INVALID_SNAPSHOT_FILE", "Collection snapshot file is missing or exceeds the size limit");
  }
  const snapshot = JSON.parse(await readFile(snapshotPath, "utf8"));
  validateIntelligenceSnapshot(snapshot);

  const pool = new Pool({
    connectionString: databaseUrl,
    max: 2,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    statement_timeout: 15000,
    application_name: "casefile-collection-ingestion",
    ...(process.env.PGSSL === "require" ? { ssl: { rejectUnauthorized: true } } : {}),
  });
  try {
    const resolveWorkspaceRequest = createWorkerWorkspaceResolver({ pool, actorId });
    const repository = createIntelligenceRepository({
      adapter: createPostgresIntelligenceAdapter({ pool }),
    });
    const ingest = createCollectionIngestionService({ repository, resolveWorkspaceRequest });
    const result = await ingest({ workspaceId, investigationId, snapshot });
    process.stdout.write(JSON.stringify({ status: "ingested", ...result }) + "\n");
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write("CASEFILE collection ingestion failed: "
      + (error?.code ?? "INGESTION_FAILED") + "\n");
    process.exitCode = 1;
  });
}
