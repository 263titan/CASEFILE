import assert from "node:assert/strict";
import test from "node:test";
import { createPostgresIntelligenceAdapter } from "./postgres-intelligence-adapter.mjs";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";
const investigationId = "case-001";
const snapshot = { schemaVersion: 1, generatedAt: "2026-12-28T10:00:00.000Z", items: [] };
const reviewQueue = { schemaVersion: 1, generatedAt: snapshot.generatedAt, entries: [] };
const row = {
  workspace_id: workspaceId, investigation_id: investigationId, revision: 1,
  snapshot, review_queue: reviewQueue, source_health_history: null, updated_by: actorId,
};
const event = {
  eventType: "intelligence.review.decided", workspaceId, investigationId, actorId,
  targetId: "source:item", occurredAt: "2026-12-28T10:01:00.000Z",
  details: { decision: "dismiss", rationale: "Out of scope." },
};

function fakePool(responses = []) {
  const calls = [];
  const client = {
    async query(text, values = []) {
      calls.push({ text, values });
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(text) || text.startsWith("SELECT set_config")) return { rows: [] };
      const next = responses.shift() ?? { rows: [] };
      if (next instanceof Error) throw next;
      return next;
    },
    release(error) { calls.push({ release: true, error }); },
  };
  return { calls, async connect() { return client; } };
}

test("loads intelligence state with both workspace and investigation predicates", async () => {
  const pool = fakePool([{ rows: [row] }]);
  const adapter = createPostgresIntelligenceAdapter({ pool });
  const loaded = await adapter.load({ workspaceId, investigationId, actorId });
  assert.deepEqual(loaded, {
    workspaceId, investigationId, revision: 1, snapshot, reviewQueue,
    sourceHealthHistory: null, updatedBy: actorId,
  });
  const query = pool.calls.find((call) => call.text?.startsWith("SELECT workspace_id"));
  assert.match(query.text, /workspace_id = \$1::uuid AND investigation_id = \$2/);
  assert.deepEqual(query.values, [workspaceId, investigationId]);
});

test("atomically updates the review queue and appends a tenant-attributed audit row", async () => {
  const updated = { ...row, revision: 2, review_queue: { ...reviewQueue, entries: [{ id: "x" }] } };
  const pool = fakePool([{ rows: [updated] }, { rows: [] }]);
  const adapter = createPostgresIntelligenceAdapter({ pool });
  const saved = await adapter.saveReviewDecision({
    workspaceId, investigationId, actorId, expectedRevision: 1,
    reviewQueue: updated.review_queue, updatedBy: actorId, auditEvent: event,
  });
  assert.equal(saved.revision, 2);
  const update = pool.calls.find((call) => call.text?.startsWith("WITH stamp"));
  assert.match(update.text, /workspace_id = \$1::uuid AND reviews.investigation_id = \$2/);
  assert.match(update.text, /reviews.revision = \$3/);
  assert.deepEqual(update.values, [workspaceId, investigationId, 1, null, JSON.stringify(updated.review_queue), actorId]);
  const audit = pool.calls.find((call) => call.text?.startsWith("INSERT INTO casefile_audit_events"));
  assert.ok(audit);
  assert.equal(audit.values[3], "intelligence.review.decided");
  assert.equal(audit.values[4], "intelligence_review_queue");
  assert.equal(audit.values[5], investigationId);
  assert.ok(pool.calls.findIndex((call) => call.text?.startsWith("INSERT INTO casefile_audit_events"))
    < pool.calls.findIndex((call) => call.text === "COMMIT"));
});

test("rolls back the queue update if audit append fails", async () => {
  const auditError = Object.assign(new Error("audit unavailable"), { code: "08006" });
  const pool = fakePool([{ rows: [row] }, auditError]);
  const adapter = createPostgresIntelligenceAdapter({ pool });
  await assert.rejects(adapter.saveReviewDecision({
    workspaceId, investigationId, actorId, expectedRevision: 1,
    reviewQueue, updatedBy: actorId, auditEvent: event,
  }), auditError);
  assert.ok(pool.calls.some((call) => call.text === "ROLLBACK"));
});

test("fails closed for stale revisions and missing inboxes", async () => {
  const stale = fakePool([{ rows: [] }, { rows: [{ revision: 3 }] }]);
  await assert.rejects(createPostgresIntelligenceAdapter({ pool: stale }).saveReviewDecision({
    workspaceId, investigationId, actorId, expectedRevision: 1,
    reviewQueue, updatedBy: actorId, auditEvent: event,
  }), { code: "REVISION_CONFLICT" });
  const missing = fakePool([{ rows: [] }, { rows: [] }]);
  assert.equal(await createPostgresIntelligenceAdapter({ pool: missing }).saveReviewDecision({
    workspaceId, investigationId, actorId, expectedRevision: 1,
    reviewQueue, updatedBy: actorId, auditEvent: event,
  }), null);
});

test("rejects invalid identity and actor mismatch before opening a transaction", async () => {
  const pool = fakePool();
  const adapter = createPostgresIntelligenceAdapter({ pool });
  await assert.rejects(adapter.load({ workspaceId: "forged", investigationId, actorId }), { code: "INVALID_DATABASE_ID" });
  await assert.rejects(adapter.saveReviewDecision({
    workspaceId, investigationId, actorId, expectedRevision: 1,
    reviewQueue, updatedBy: workspaceId, auditEvent: event,
  }), { code: "ACTOR_MISMATCH" });
  assert.equal(pool.calls.length, 0);
});
