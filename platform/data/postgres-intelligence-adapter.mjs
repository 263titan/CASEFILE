/**
 * PostgreSQL persistence adapter for the private intelligence review repository.
 * Requires a node-postgres-compatible pool and the private persistence migrations.
 */
import { createHash, randomUUID } from "node:crypto";
import { appendSourceHealthRun } from "../intelligence/source-health.mjs";
import { createIntelligenceReviewQueue, validateIntelligenceReviewQueue } from "../intelligence/review.mjs";
import { validateIntelligenceSnapshot } from "../intelligence/snapshot.mjs";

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
  if (typeof investigationId !== "string" || !investigationId.trim() || investigationId.length > 160) {
    throw fail("INVALID_INPUT", "investigationId must contain 1 to 160 characters");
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
    "VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7::timestamptz, $8, $9, $10::jsonb)",
    [randomUUID(), workspaceId, actorId, event.eventType, "intelligence_review_queue",
      investigationId, event.occurredAt, randomUUID(), "Analyst recorded an intelligence review decision",
      JSON.stringify({ targetId: event.targetId, ...event.details })],
  );
}

function stableItem(item) {
  const { collectedAt: _collectedAt, crawl: _crawl, ...substantive } = item;
  if (substantive.provenance && typeof substantive.provenance === "object") {
    const {
      catalogueVersion: _catalogueVersion,
      catalogueReleasedAt: _catalogueReleasedAt,
      ...stableProvenance
    } = substantive.provenance;
    substantive.provenance = stableProvenance;
  }
  return JSON.stringify(substantive);
}

function itemFingerprint(item) {
  return createHash("sha256").update(stableItem(item)).digest("hex");
}

async function persistDecisionLedger(client, { workspaceId, investigationId, actorId }, entry) {
  if (!entry || entry.status === "pending" || !Array.isArray(entry.decisions) || entry.decisions.length !== 1) {
    throw fail("INVALID_REVIEW_DECISION", "A terminal review entry is required for the decision ledger");
  }
  await client.query(
    "INSERT INTO casefile_intelligence_review_decisions " +
    "(workspace_id, investigation_id, item_id, item_fingerprint, review_entry, created_by) " +
    "VALUES ($1::uuid, $2, $3, $4, $5::jsonb, $6::uuid) ON CONFLICT DO NOTHING",
    [workspaceId, investigationId, entry.itemId, itemFingerprint(entry.item), JSON.stringify(entry), actorId],
  );
}

function reconcileReviewQueue(previous, next, decisionRows = []) {
  const previousById = new Map(previous.entries.map((entry) => [entry.itemId, entry]));
  const durableById = new Map();
  for (const row of decisionRows) {
    const list = durableById.get(row.item_id) ?? [];
    list.push({ fingerprint: String(row.item_fingerprint).trim(), entry: decodeJson(row.review_entry, "intelligence review decision") });
    durableById.set(row.item_id, list);
  }
  const matchingDecision = (entry) => durableById.get(entry.itemId)
    ?.find((candidate) => candidate.fingerprint === itemFingerprint(entry.item))?.entry ?? null;
  const matchingPrevious = (entry) => {
    const prior = previousById.get(entry.itemId);
    return prior && stableItem(prior.item) === stableItem(entry.item) ? prior : null;
  };
  const unchanged = new Set(next.entries.filter((entry) =>
    matchingDecision(entry) || matchingPrevious(entry),
  ).map((entry) => entry.itemId));
  const entries = next.entries.map((entry) => {
    const prior = matchingDecision(entry) ?? matchingPrevious(entry);
    if (!prior || prior.status === "pending") return entry;
    if (prior.status === "duplicate" && !unchanged.has(prior.decisions[0]?.duplicateOf)) return entry;
    const restored = structuredClone(prior);
    return {
      ...restored,
      item: structuredClone(entry.item),
      ...(restored.leadProposal ? {
        leadProposal: {
          ...restored.leadProposal,
          provenance: structuredClone(entry.item.provenance),
        },
      } : {}),
    };
  });
  return { schemaVersion: 1, generatedAt: next.generatedAt, entries };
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
          "SET revision = reviews.revision + 1, review_queue = $4::jsonb, updated_by = $5::uuid, " +
          "updated_at = stamp.at FROM stamp " +
          "WHERE reviews.workspace_id = $1::uuid AND reviews.investigation_id = $2 " +
          "AND reviews.revision = $3 " +
          "RETURNING reviews.workspace_id, reviews.investigation_id, reviews.revision, " +
          "reviews.snapshot, reviews.review_queue, reviews.source_health_history, reviews.updated_by",
          [workspaceId, investigationId, expectedRevision, JSON.stringify(reviewQueue), actorId],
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
        const decidedEntry = reviewQueue.entries.find((entry) => entry.itemId === auditEvent.targetId);
        await persistDecisionLedger(client, { workspaceId, investigationId, actorId }, decidedEntry);
        await appendReviewAudit(client, auditEvent, workspaceId, investigationId, actorId);
        return stateFromRow(result.rows[0]);
      });
    },

    async ingestCollection({ workspaceId, investigationId, actorId, snapshot }) {
      assertScope({ workspaceId, investigationId, actorId });
      const nextQueue = createIntelligenceReviewQueue(snapshot);
      const snapshotDigest = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
      return inActorTransaction(pool, actorId, async (client) => {
        // Serialize first-time creation as well as subsequent runs; a row lock
        // alone cannot protect an investigation that has no row yet.
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [workspaceId + ":" + investigationId],
        );
        const loaded = await client.query(
          "SELECT workspace_id, investigation_id, revision, snapshot, review_queue, " +
          "source_health_history, updated_by FROM casefile_intelligence_reviews " +
          "WHERE workspace_id = $1::uuid AND investigation_id = $2 FOR UPDATE",
          [workspaceId, investigationId],
        );
        const current = stateFromRow(loaded.rows[0]);
        if (current) {
          validateIntelligenceSnapshot(current.snapshot);
          validateIntelligenceReviewQueue(current.reviewQueue);
          if (current.reviewQueue.generatedAt !== current.snapshot.generatedAt
            || current.reviewQueue.entries.length !== current.snapshot.items.length) {
            throw fail("INVALID_DATABASE_RECORD", "Stored review queue does not match its collection snapshot");
          }
          const currentItems = new Map(current.snapshot.items.map((item) => [item.id, item]));
          for (const entry of current.reviewQueue.entries) {
            if (!currentItems.has(entry.itemId) || JSON.stringify(currentItems.get(entry.itemId)) !== JSON.stringify(entry.item)) {
              throw fail("INVALID_DATABASE_RECORD", "Stored review item does not match its collection snapshot");
            }
          }
          for (const entry of current.reviewQueue.entries) {
            if (entry.status !== "pending") await persistDecisionLedger(client, { workspaceId, investigationId, actorId }, entry);
          }
        }
        const decisionResult = await client.query(
          "SELECT item_id, item_fingerprint, review_entry FROM casefile_intelligence_review_decisions " +
          "WHERE workspace_id = $1::uuid AND investigation_id = $2 AND item_id = ANY($3::text[])",
          [workspaceId, investigationId, snapshot.items.map((item) => item.id)],
        );
        const reviewQueue = current
          ? reconcileReviewQueue(current.reviewQueue, nextQueue, decisionResult.rows)
          : reconcileReviewQueue({ entries: [] }, nextQueue, decisionResult.rows);
        validateIntelligenceReviewQueue(reviewQueue);
        const runInsert = await client.query(
          "INSERT INTO casefile_intelligence_collection_runs " +
          "(workspace_id, investigation_id, snapshot_digest, generated_at, snapshot, review_queue, created_by) " +
          "VALUES ($1::uuid, $2, $3, $4::timestamptz, $5::jsonb, $6::jsonb, $7::uuid) " +
          "ON CONFLICT (workspace_id, investigation_id, snapshot_digest) DO NOTHING " +
          "RETURNING snapshot_digest",
          [workspaceId, investigationId, snapshotDigest, snapshot.generatedAt,
            JSON.stringify(snapshot), JSON.stringify(reviewQueue), actorId],
        );
        if (runInsert.rows.length === 0) {
          // An identical snapshot was already committed. Never rewind a newer
          // inbox or overwrite analyst decisions on an idempotent retry.
          if (!current) throw fail("IDEMPOTENCY_STATE_MISSING", "Collection run exists without its current inbox");
          return current;
        }

        const sourceHealthHistory = appendSourceHealthRun(current?.sourceHealthHistory ?? null, snapshot);
        let saved;
        if (!current) {
          const inserted = await client.query(
            "INSERT INTO casefile_intelligence_reviews " +
            "(workspace_id, investigation_id, revision, snapshot, review_queue, source_health_history, updated_by) " +
            "VALUES ($1::uuid, $2, 1, $3::jsonb, $4::jsonb, $5::jsonb, $6::uuid) " +
            "RETURNING workspace_id, investigation_id, revision, snapshot, review_queue, source_health_history, updated_by",
            [workspaceId, investigationId, JSON.stringify(snapshot), JSON.stringify(reviewQueue),
              JSON.stringify(sourceHealthHistory), actorId],
          );
          saved = stateFromRow(inserted.rows[0]);
        } else {
          const updated = await client.query(
            "UPDATE casefile_intelligence_reviews SET revision = revision + 1, snapshot = $3::jsonb, " +
            "review_queue = $4::jsonb, source_health_history = $5::jsonb, updated_by = $6::uuid, " +
            "updated_at = clock_timestamp() WHERE workspace_id = $1::uuid AND investigation_id = $2 " +
            "RETURNING workspace_id, investigation_id, revision, snapshot, review_queue, source_health_history, updated_by",
            [workspaceId, investigationId, JSON.stringify(snapshot), JSON.stringify(reviewQueue),
              JSON.stringify(sourceHealthHistory), actorId],
          );
          saved = stateFromRow(updated.rows[0]);
        }

        const preservedDecisionCount = reviewQueue.entries.filter((entry) => entry.status !== "pending").length;
        await client.query(
          "INSERT INTO casefile_audit_events " +
          "(id, workspace_id, actor_id, action, resource_type, resource_id, occurred_at, request_id, summary, metadata) " +
          "VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7::timestamptz, $8, $9, $10::jsonb)",
          [randomUUID(), workspaceId, actorId, "intelligence.collection.ingested",
            "intelligence_collection_run", investigationId, snapshot.generatedAt, randomUUID(),
            "A validated public intelligence collection was ingested",
            JSON.stringify({ snapshotDigest, itemCount: snapshot.items.length,
              sourceCount: snapshot.sources.length, preservedDecisionCount })],
        );
        return saved;
      });
    },
  });
}
