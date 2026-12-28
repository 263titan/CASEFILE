import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { createPostgresIntelligenceAdapter } from "./postgres-intelligence-adapter.mjs";
import { createIntelligenceReviewQueue, decideIntelligenceReview } from "../intelligence/review.mjs";
import { appendSourceHealthRun, createSourceHealthHistory } from "../intelligence/source-health.mjs";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";
const investigationId = "case-001";
const snapshot = { schemaVersion: 1, generatedAt: "2026-12-28T10:00:00.000Z", items: [] };
const reviewQueue = { schemaVersion: 1, generatedAt: snapshot.generatedAt, entries: [] };
const reviewItem = {
  id: "source:item", sourceId: "source", title: "Test advisory", url: "https://example.com/item",
  tags: [], assessment: "unverified", collectedAt: snapshot.generatedAt, publishedAt: null,
  provenance: { method: "public-feed", feedUrl: "https://example.com/feed", publisher: "Example" },
};
const dismissedQueue = {
  schemaVersion: 1, generatedAt: snapshot.generatedAt,
  entries: [{ itemId: reviewItem.id, status: "dismissed", item: reviewItem, decisions: [{
    id: "review:source:item:2026-12-28T10:01:00.000Z:" + actorId,
    itemId: reviewItem.id, analystId: actorId, decision: "dismiss", status: "dismissed",
    rationale: "Out of scope.", decidedAt: "2026-12-28T10:01:00.000Z",
  }] }],
};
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
  const updated = { ...row, revision: 2, review_queue: dismissedQueue };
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
  assert.deepEqual(update.values, [workspaceId, investigationId, 1, JSON.stringify(updated.review_queue), actorId]);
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
  const pool = fakePool([{ rows: [row] }, { rows: [] }, auditError]);
  const adapter = createPostgresIntelligenceAdapter({ pool });
  await assert.rejects(adapter.saveReviewDecision({
    workspaceId, investigationId, actorId, expectedRevision: 1,
    reviewQueue: dismissedQueue, updatedBy: actorId, auditEvent: event,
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


function collectionSnapshot(generatedAt, title = "Public advisory requiring review") {
  return {
    schemaVersion: 1,
    generatedAt,
    collector: {
      name: "CASEFILE public intelligence intake",
      version: "1.1.0",
      scope: "curated-public-sources-only",
    },
    summary: {
      sourcesAttempted: 1,
      sourcesSucceeded: 1,
      itemsCollected: 1,
      correlationCandidates: 0,
      errors: 0,
    },
    sources: [{
      sourceId: "source-a",
      status: "ok",
      count: 1,
      httpStatus: 200,
      durationMs: 25,
      responseBytes: 512,
    }],
    items: [{
      id: "source-a:item-1",
      sourceId: "source-a",
      title,
      url: "https://publisher.example.test/advisory",
      publishedAt: null,
      collectedAt: generatedAt,
      summary: "A public advisory that requires independent corroboration.",
      tags: ["cybersecurity"],
      assessment: "unverified",
      provenance: {
        method: "public-feed",
        feedUrl: "https://publisher.example.test/feed",
        publisher: "Publisher",
      },
    }],
    correlationSuggestions: [],
    errors: [],
  };
}

function withCatalogueMetadata(snapshot, catalogueVersion, catalogueReleasedAt) {
  snapshot.items[0].provenance = {
    method: "public-json-catalogue",
    feedUrl: "https://publisher.example.test/catalogue.json",
    publisher: "Publisher",
    catalogueVersion,
    catalogueReleasedAt,
  };
  return snapshot;
}

function emptyCollectionSnapshot(generatedAt) {
  const snapshot = collectionSnapshot(generatedAt);
  snapshot.items = [];
  snapshot.sources[0].count = 0;
  snapshot.summary.itemsCollected = 0;
  return snapshot;
}

function collectionRow(snapshot, reviewQueue, revision = 1, sourceHealthHistory = createSourceHealthHistory(snapshot)) {
  return {
    workspace_id: workspaceId,
    investigation_id: investigationId,
    revision,
    snapshot,
    review_queue: reviewQueue,
    source_health_history: sourceHealthHistory,
    updated_by: actorId,
  };
}

test("ingests a first collection into a tenant-scoped inbox and immutable run history", async () => {
  const nextSnapshot = collectionSnapshot("2026-12-28T10:00:00.000Z");
  const queue = createIntelligenceReviewQueue(nextSnapshot);
  const insertedRow = collectionRow(nextSnapshot, queue);
  const pool = fakePool([
    { rows: [] }, // advisory lock
    { rows: [] }, // no current inbox
    { rows: [] }, // no prior decision ledger rows
    { rows: [{ snapshot_digest: "a".repeat(64) }] }, // immutable run inserted
    { rows: [insertedRow] }, // current inbox inserted
    { rows: [] }, // audit event
  ]);
  const adapter = createPostgresIntelligenceAdapter({ pool });
  const saved = await adapter.ingestCollection({
    workspaceId, investigationId, actorId, snapshot: nextSnapshot,
  });
  assert.equal(saved.revision, 1);
  assert.equal(saved.reviewQueue.entries.length, 1);
  const run = pool.calls.find((call) => call.text?.startsWith("INSERT INTO casefile_intelligence_collection_runs"));
  assert.ok(run);
  assert.equal(run.values[0], workspaceId);
  assert.equal(run.values[1], investigationId);
  assert.equal(JSON.parse(run.values[4]).items.length, 1);
  assert.equal(JSON.parse(run.values[5]).entries.length, 1);
  assert.ok(pool.calls.some((call) => call.text?.startsWith("INSERT INTO casefile_audit_events")));
  assert.ok(pool.calls.some((call) => call.text === "COMMIT"));
});

test("identical collection retries are idempotent and do not rewind analyst state", async () => {
  const nextSnapshot = collectionSnapshot("2026-12-28T10:00:00.000Z");
  const queue = createIntelligenceReviewQueue(nextSnapshot);
  const current = collectionRow(nextSnapshot, queue);
  const pool = fakePool([
    { rows: [] }, { rows: [current] }, { rows: [] }, { rows: [] }, // lock, current row, ledger lookup, duplicate run
  ]);
  const saved = await createPostgresIntelligenceAdapter({ pool }).ingestCollection({
    workspaceId, investigationId, actorId, snapshot: nextSnapshot,
  });
  assert.deepEqual(saved.reviewQueue, queue);
  assert.equal(pool.calls.some((call) => call.text?.startsWith("UPDATE casefile_intelligence_reviews")), false);
  assert.equal(pool.calls.some((call) => call.text?.startsWith("INSERT INTO casefile_audit_events")), false);
  assert.ok(pool.calls.some((call) => call.text === "COMMIT"));
});

test("preserves decisions when collection timestamps and catalogue release metadata change", async () => {
  const previousSnapshot = withCatalogueMetadata(
    collectionSnapshot("2026-12-28T10:00:00.000Z"), "2026.12.23", "2026-12-23T00:00:00.000Z",
  );
  const previousQueue = decideIntelligenceReview(createIntelligenceReviewQueue(previousSnapshot), {
    itemId: previousSnapshot.items[0].id,
    analystId: actorId,
    decision: "accept-as-lead",
    rationale: "Retain as a lead pending independent corroboration.",
    decidedAt: "2026-12-28T10:01:00.000Z",
  });
  const previousHealth = createSourceHealthHistory(previousSnapshot);
  const current = collectionRow(previousSnapshot, previousQueue, 1, previousHealth);
  const nextSnapshot = withCatalogueMetadata(
    collectionSnapshot("2026-12-28T10:30:00.000Z"), "2026.12.28", "2026-12-28T00:00:00.000Z",
  );
  const nextQueue = {
    ...createIntelligenceReviewQueue(nextSnapshot),
    entries: [{
      ...createIntelligenceReviewQueue(nextSnapshot).entries[0],
      status: "accepted",
      decisions: structuredClone(previousQueue.entries[0].decisions),
      leadProposal: {
        ...structuredClone(previousQueue.entries[0].leadProposal),
        provenance: structuredClone(nextSnapshot.items[0].provenance),
      },
    }],
  };
  const nextHealth = appendSourceHealthRun(previousHealth, nextSnapshot);
  const updated = collectionRow(nextSnapshot, nextQueue, 2, nextHealth);
  const pool = fakePool([
    { rows: [] }, { rows: [current] }, { rows: [] }, { rows: [] },
    { rows: [{ snapshot_digest: "b".repeat(64) }] },
    { rows: [updated] }, { rows: [] },
  ]);
  const saved = await createPostgresIntelligenceAdapter({ pool }).ingestCollection({
    workspaceId, investigationId, actorId, snapshot: nextSnapshot,
  });
  assert.equal(saved.revision, 2);
  assert.equal(saved.reviewQueue.entries[0].status, "accepted");
  assert.equal(saved.reviewQueue.entries[0].item.collectedAt, nextSnapshot.generatedAt);
  assert.equal(saved.reviewQueue.entries[0].leadProposal.assessment, "unverified");
  assert.equal(saved.reviewQueue.entries[0].leadProposal.provenance.catalogueVersion, "2026.12.28");
  const run = pool.calls.find((call) => call.text?.startsWith("INSERT INTO casefile_intelligence_collection_runs"));
  assert.equal(JSON.parse(run.values[5]).entries[0].status, "accepted");
  const audit = pool.calls.find((call) => call.text?.startsWith("INSERT INTO casefile_audit_events"));
  assert.equal(audit.values[3], "intelligence.collection.ingested");
});

test("resets a prior decision when substantive source content changes under the same item ID", async () => {
  const previousSnapshot = collectionSnapshot("2026-12-28T10:00:00.000Z");
  const previousQueue = decideIntelligenceReview(createIntelligenceReviewQueue(previousSnapshot), {
    itemId: previousSnapshot.items[0].id,
    analystId: actorId,
    decision: "accept-as-lead",
    rationale: "Retain as a lead pending corroboration.",
    decidedAt: "2026-12-28T10:01:00.000Z",
  });
  const previousHealth = createSourceHealthHistory(previousSnapshot);
  const current = collectionRow(previousSnapshot, previousQueue, 1, previousHealth);
  const changedSnapshot = collectionSnapshot("2026-12-28T10:30:00.000Z", "Materially changed advisory title");
  const changedQueue = createIntelligenceReviewQueue(changedSnapshot);
  const changedHealth = appendSourceHealthRun(previousHealth, changedSnapshot);
  const updated = collectionRow(changedSnapshot, changedQueue, 2, changedHealth);
  const pool = fakePool([
    { rows: [] }, { rows: [current] }, { rows: [] }, { rows: [] },
    { rows: [{ snapshot_digest: "c".repeat(64) }] },
    { rows: [updated] }, { rows: [] },
  ]);
  const saved = await createPostgresIntelligenceAdapter({ pool }).ingestCollection({
    workspaceId, investigationId, actorId, snapshot: changedSnapshot,
  });
  assert.equal(saved.reviewQueue.entries[0].status, "pending");
  assert.equal(saved.reviewQueue.entries[0].decisions.length, 0);
  const run = pool.calls.find((call) => call.text?.startsWith("INSERT INTO casefile_intelligence_collection_runs"));
  assert.equal(JSON.parse(run.values[5]).entries[0].status, "pending");
});


test("restores an unchanged analyst decision from the durable ledger after an item disappears", async () => {
  const nextSnapshot = collectionSnapshot("2026-12-28T11:00:00.000Z");
  const historicalQueue = decideIntelligenceReview(createIntelligenceReviewQueue(
    collectionSnapshot("2026-12-28T10:00:00.000Z"),
  ), {
    itemId: "source-a:item-1",
    analystId: actorId,
    decision: "accept-as-lead",
    rationale: "Retain pending corroboration.",
    decidedAt: "2026-12-28T10:01:00.000Z",
  });
  const historicalEntry = historicalQueue.entries[0];
  const { collectedAt: _collectedAt, crawl: _crawl, ...substantive } = historicalEntry.item;
  const fingerprint = createHash("sha256").update(JSON.stringify(substantive)).digest("hex");
  const restoredQueue = {
    ...createIntelligenceReviewQueue(nextSnapshot),
    entries: [{
      ...createIntelligenceReviewQueue(nextSnapshot).entries[0],
      status: "accepted",
      decisions: structuredClone(historicalEntry.decisions),
      leadProposal: structuredClone(historicalEntry.leadProposal),
    }],
  };
  const emptySnapshot = emptyCollectionSnapshot("2026-12-28T10:30:00.000Z");
  const current = collectionRow(emptySnapshot, createIntelligenceReviewQueue(emptySnapshot), 2);
  const nextHealth = appendSourceHealthRun(current.source_health_history, nextSnapshot);
  const restoredRow = collectionRow(nextSnapshot, restoredQueue, 3, nextHealth);
  const pool = fakePool([
    { rows: [] }, // advisory lock
    { rows: [current] }, // latest collection no longer contains the item
    { rows: [{
      item_id: historicalEntry.itemId,
      item_fingerprint: fingerprint,
      review_entry: historicalEntry,
    }] }, // durable decision ledger
    { rows: [{ snapshot_digest: "d".repeat(64) }] }, // run insert
    { rows: [restoredRow] }, // inbox update
    { rows: [] }, // audit append
  ]);
  const saved = await createPostgresIntelligenceAdapter({ pool }).ingestCollection({
    workspaceId, investigationId, actorId, snapshot: nextSnapshot,
  });
  assert.equal(saved.reviewQueue.entries[0].status, "accepted");
  assert.equal(saved.reviewQueue.entries[0].leadProposal.assessment, "unverified");
});
