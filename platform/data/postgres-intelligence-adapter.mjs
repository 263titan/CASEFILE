/**
 * PostgreSQL persistence adapter for the private intelligence review repository.
 * Requires a node-postgres-compatible pool and the private persistence migrations.
 */
import { randomUUID } from "node:crypto";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function assertScope({ workspaceId, investigationId, actorId }) {
  if (typeof workspaceId !== "string" || !UUID_PATTERN.test(workspaceId)
    || typeof actorId !== "string" || !UUID_PATTERN.test(actorId)) {
    throw fail("INVALID_DATABASE_ID", "Workspace and actor identifiers must be UUIDs");
  }
  if (typeof investigationId !== "string" || !investigationId.trim() || investigationId.length > 256) {
    throw fail("INVALID_INPUT", "investigationId must contain 1 to 256 characters");
  }
}

function decodeJson(value, field) {
  const decoded = typeof value === "string" ? JSON.parse(value) : value;
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
    throw fail("INVALID_DATABASE_RECORD", "Database returned an invalid " + field);
  }
  return decoded;
}

function stateFromRow(row) {
  if (!row) return null;
  return {
    workspaceId: row.workspace_id,
    investigationId: row.investigation_id,
    revision: row.revision,
    snapshot: decodeJson(row.snapshot, "intelligence snapshot"),
    reviewQueue: decodeJson(row.review_queue, "intelligence review queue"),
    sourceHealthHistory: row.source_health_history === null
      ? null : decodeJson(row.source_health_history, "source health history"),
    updatedBy: row.updated_by,
  };
}

function normalizeError(error) {
  if (error?.code === "42501") return fail("FORBIDDEN", "Database policy rejected the operation");
  if (error?.code === "23514") return fail("INVALID_DATABASE_RECORD", "Database constraints rejected intelligence state");
  if (error?.code === "23503") return fail("INVALID_REFERENCE", "Workspace does not exist");
  if (error?.code === "22P02") return fail("INVALID_DATABASE_ID", "A database identifier has an invalid format");
  if (error?.code === "40001" || error?.code === "40P01") {
    return fail("TRANSACTION_RETRY_REQUIRED", "Database transaction must be retried");
  }
  return error;
}

async function inActorTransaction(pool, actorId, operation) {
  const client = await pool.connect();
  let began = false;
  let releaseError;
  try {
    await client.query("BEGIN");
    began = true;
    await client.query("SELECT set_config('casefile.actor_id', $1, true)", [actorId]);
    const result = await operation(client);
    await client.query("COMMIT");
    began = false;
    return result;
  } catch (error) {
    if (began) {
      try { await client.query("ROLLBACK"); } catch (rollbackError) { releaseError = rollbackError; }
    }
    throw normalizeError(error);
  } finally {
    client.release(releaseError);
  }
}

function validateAuditEvent(event, workspaceId, investigationId, actorId) {
  if (!event || event.eventType !== "intelligence.review.decided"
    || event.workspaceId !== workspaceId || event.investigationId !== investigationId
    || event.actorId !== actorId || typeof event.targetId !== "string"
    || !event.details || typeof event.details !== "object"
    || typeof event.occurredAt !== "string" || !Number.isFinite(Date.parse(event.occurredAt))) {
    throw fail("INVALID_AUDIT_EVENT", "Intelligence review audit attribution is invalid");
  }
}

async function appendReviewAudit(client, event, workspaceId, investigationId, actorId) {
  validateAuditEvent(event, workspaceId, investigationId, actorId);
  await client.query(
    "INSERT INTO casefile_audit_events " +
    "(id, workspace_id, actor_id, action, resource_type, resource_id, occurred_at, request_id, summary, metadata) " +
    "VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7::timestamptz, $8::uuid, $9, $10::jsonb)",
    [randomUUID(), workspaceId, actorId, event.eventType, "intelligence_review_queue",
      investigationId, event.occurredAt, randomUUID(), "Analyst recorded an intelligence review decision",
      JSON.stringify({ targetId: event.targetId, ...event.details })],
  );
}

export function createPostgresIntelligenceAdapter({ pool } = {}) {
  if (!pool || typeof pool.connect !== "function") {
    throw new TypeError("A node-postgres-compatible pool is required");
  }

  return Object.freeze({
    async load({ workspaceId, investigationId, actorId }) {
      assertScope({ workspaceId, investigationId, actorId });
      return inActorTransaction(pool, actorId, async (client) => {
        const result = await client.query(
          "SELECT workspace_id, investigation_id, revision, snapshot, review_queue, " +
          "source_health_history, updated_by FROM casefile_intelligence_reviews " +
          "WHERE workspace_id = $1::uuid AND investigation_id = $2 LIMIT 1",
          [workspaceId, investigationId],
        );
        return stateFromRow(result.rows[0]);
      });
    },

    async saveReviewDecision({
      workspaceId, investigationId, actorId, expectedRevision, reviewQueue, updatedBy, auditEvent,
    }) {
      assertScope({ workspaceId, investigationId, actorId });
      if (updatedBy !== actorId) throw fail("ACTOR_MISMATCH", "updatedBy must match the verified actor");
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
        throw fail("INVALID_REVISION", "expectedRevision must be a positive integer");
      }
      if (!reviewQueue || typeof reviewQueue !== "object" || Array.isArray(reviewQueue)) {
        throw fail("INVALID_INPUT", "A validated review queue is required");
      }
      return inActorTransaction(pool, actorId, async (client) => {
        const result = await client.query(
          "WITH stamp AS (SELECT clock_timestamp() AS at) " +
          "UPDATE casefile_intelligence_reviews AS reviews " +
          "SET revision = reviews.revision + 1, review_queue = $5::jsonb, updated_by = $6::uuid, " +
          "updated_at = stamp.at FROM stamp " +
          "WHERE reviews.workspace_id = $1::uuid AND reviews.investigation_id = $2 " +
          "AND reviews.revision = $3 " +
          "RETURNING reviews.workspace_id, reviews.investigation_id, reviews.revision, " +
          "reviews.snapshot, reviews.review_queue, reviews.source_health_history, reviews.updated_by",
          [workspaceId, investigationId, expectedRevision, null, JSON.stringify(reviewQueue), actorId],
        );
        if (result.rows.length !== 1) {
          const current = await client.query(
            "SELECT revision FROM casefile_intelligence_reviews " +
            "WHERE workspace_id = $1::uuid AND investigation_id = $2 LIMIT 1",
            [workspaceId, investigationId],
          );
          if (current.rows.length === 0) return null;
          throw fail("REVISION_CONFLICT", "Intelligence inbox changed since it was read");
        }
        await appendReviewAudit(client, auditEvent, workspaceId, investigationId, actorId);
        return stateFromRow(result.rows[0]);
      });
    },
  });
}
