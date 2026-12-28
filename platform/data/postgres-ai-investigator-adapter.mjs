import { isTrustedWorkspaceContext } from "../security/request-context.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function assertUuid(value, field) {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw fail("INVALID_DATABASE_ID", field + " must be a UUID");
  }
}

function decode(row) {
  if (!row) return null;
  const findings = typeof row.findings === "string" ? JSON.parse(row.findings) : row.findings;
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    investigationId: row.investigation_id,
    actorId: row.actor_id,
    model: row.model_id,
    evidenceGeneratedAt: new Date(row.evidence_generated_at).toISOString(),
    evidenceCount: row.evidence_count,
    findings,
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export function createPostgresAIInvestigationRepository({ pool } = {}) {
  if (!pool || typeof pool.connect !== "function") {
    throw new TypeError("A node-postgres-compatible pool is required");
  }

  return Object.freeze({
    async persist({ context, investigationId, record, auditEvent } = {}) {
      if (!isTrustedWorkspaceContext(context)) {
        throw fail("INVALID_REQUEST_CONTEXT", "A trusted workspace request context is required");
      }
      assertUuid(context.workspaceId, "workspaceId");
      assertUuid(context.actorId, "actorId");
      if (typeof investigationId !== "string" || !investigationId.trim()
        || investigationId.length > 160 || !record || !auditEvent) {
        throw fail("INVALID_INPUT", "Investigation identity, finding and audit event are required");
      }
      if (record.workspaceId !== context.workspaceId
        || record.actorId !== context.actorId
        || record.investigationId !== investigationId
        || record.status !== "human-review-required"
        || !UUID_PATTERN.test(record.id ?? "")
        || !Number.isSafeInteger(record.evidenceCount)
        || !record.findings || typeof record.findings !== "object"
        || auditEvent.targetId !== record.id
        || auditEvent.eventType !== "ai.investigation.completed") {
        throw fail("INVALID_INPUT", "Finding does not match the trusted request scope");
      }

      const client = await pool.connect();
      let began = false;
      let releaseError;
      try {
        await client.query("BEGIN");
        began = true;
        await client.query(
          "SELECT set_config('casefile.actor_id', $1, true)",
          [context.actorId],
        );
        const inserted = await client.query(
          "INSERT INTO casefile_ai_investigation_findings " +
          "(id, workspace_id, investigation_id, actor_id, model_id, " +
          "evidence_generated_at, evidence_count, findings, status, created_at) " +
          "VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5, $6::timestamptz, $7, $8::jsonb, $9, $10::timestamptz) " +
          "RETURNING id, workspace_id, investigation_id, actor_id, model_id, " +
          "evidence_generated_at, evidence_count, findings, status, created_at",
          [record.id, context.workspaceId, investigationId, context.actorId,
            record.model, record.evidenceGeneratedAt, record.evidenceCount,
            JSON.stringify(record.findings), record.status, record.createdAt],
        );
        if (inserted.rows.length !== 1) {
          throw fail("PERSISTENCE_FAILED", "PostgreSQL did not return the inserted finding");
        }
        await client.query(
          "INSERT INTO casefile_audit_events " +
          "(id, workspace_id, actor_id, action, resource_type, resource_id, " +
          "occurred_at, request_id, summary, metadata) " +
          "VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7::timestamptz, $8, $9, $10::jsonb)",
          [record.id, context.workspaceId, context.actorId,
            auditEvent.eventType, "ai_investigation", record.id,
            auditEvent.occurredAt, context.requestId,
            "Evidence-grounded AI findings generated; analyst review required.",
            JSON.stringify(auditEvent.details ?? {})],
        );
        await client.query("COMMIT");
        began = false;
        return decode(inserted.rows[0]);
      } catch (error) {
        if (began) {
          try { await client.query("ROLLBACK"); } catch (rollbackError) {
            releaseError = rollbackError;
          }
        }
        if (error?.code === "42501") {
          throw fail("FORBIDDEN", "Database policy rejected AI finding persistence");
        }
        if (error?.code === "23505") {
          throw fail("DUPLICATE_ID", "AI finding identifier already exists");
        }
        throw error;
      } finally {
        client.release(releaseError);
      }
    },
  });
}
