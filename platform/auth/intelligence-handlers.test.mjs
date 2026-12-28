import assert from "node:assert/strict";
import test from "node:test";
import { createIntelligenceHandlers } from "./intelligence-handlers.mjs";

const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const investigationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const context = Object.freeze({ actorId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", workspaceId, role: "reviewer" });

function response() {
  return {
    statusCode: 200, payload: null, headers: {},
    set(values) { Object.assign(this.headers, values); return this; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.payload = value; return this; },
  };
}

function snapshot() {
  const generatedAt = "2026-12-22T12:00:00.000Z";
  return {
    schemaVersion: 1, generatedAt,
    collector: { name: "CASEFILE public intelligence intake", version: "1.1.0", scope: "curated-public-sources-only" },
    summary: { sourcesAttempted: 1, sourcesSucceeded: 1, itemsCollected: 1, correlationCandidates: 0, errors: 0 },
    sources: [{ sourceId: "source-a", status: "ok", count: 1, httpStatus: 200, durationMs: 20, responseBytes: 512 }],
    items: [{
      id: "source-a:item-1", sourceId: "source-a", title: "Public reporting describes a cyber incident",
      summary: "Unverified public report.", url: "https://publisher.example.test/report",
      publishedAt: generatedAt, collectedAt: generatedAt, tags: ["incident"], assessment: "unverified",
      provenance: { method: "public-feed", feedUrl: "https://publisher.example.test/rss", publisher: "Publisher" },
    }],
    correlationSuggestions: [], errors: [],
  };
}

function harness({ authorization = { ok: true, context }, state = null } = {}) {
  const calls = [];
  const repository = {
    async load(input) { calls.push({ method: "load", input }); return state; },
    async decide(input) { calls.push({ method: "decide", input }); return state; },
  };
  const resolveWorkspaceRequest = async (input) => { calls.push({ method: "authorize", input }); return authorization; };
  const handlers = createIntelligenceHandlers({ repository, resolveWorkspaceRequest, clock: () => new Date("2026-12-28T12:00:00.000Z") });
  return { handlers, calls };
}

test("reads only an authorized investigation intelligence inbox and returns no-store projection", async () => {
  const state = { revision: 4, snapshot: snapshot(), reviewQueue: undefined, sourceHealthHistory: null };
  const { handlers, calls } = harness({ state });
  const res = response();
  await handlers.get({ params: { workspaceId, investigationId }, query: { status: "pending" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.revision, 4);
  assert.equal(res.payload.data.counts.total, 1);
  assert.equal(res.payload.data.items[0].reviewStatus, "pending");
  assert.match(res.headers["cache-control"], /no-store/);
  assert.equal(calls[0].input.action, "review.read");
  assert.equal(calls[1].input.context, context);
});

test("rejects unsupported review-state filters before touching workspace data", async () => {
  const { handlers, calls } = harness();
  const res = response();
  await handlers.get({ params: { workspaceId, investigationId }, query: { status: "verified" } }, res);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.payload, { error: "invalid_intelligence_filter" });
  assert.equal(calls.length, 0);
});

test("does not load inbox state when workspace authorization is denied", async () => {
  const { handlers, calls } = harness({ authorization: { ok: false, status: 403, error: "forbidden" } });
  const res = response();
  await handlers.get({ params: { workspaceId, investigationId }, query: {} }, res);
  assert.equal(res.statusCode, 403);
  assert.deepEqual(res.payload, { error: "forbidden" });
  assert.equal(calls.length, 1);
});

test("returns 404 when an authorized workspace has no persisted collection state", async () => {
  const { handlers } = harness();
  const res = response();
  await handlers.get({ params: { workspaceId, investigationId }, query: {} }, res);
  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.payload, { error: "intelligence_inbox_not_found" });
});

test("records analyst decisions with server-derived actor and timestamp", async () => {
  const state = { revision: 5, snapshot: snapshot(), reviewQueue: undefined, sourceHealthHistory: null };
  const { handlers, calls } = harness({ state });
  const res = response();
  await handlers.decide({
    params: { workspaceId, investigationId },
    body: { expectedRevision: 4, itemId: "source-a:item-1", decision: "accept-as-lead", rationale: "Retain for independent corroboration." },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(calls[0].input.action, "review.decide");
  const decision = calls.find((call) => call.method === "decide").input;
  assert.equal(decision.context, context);
  assert.equal(decision.expectedRevision, 4);
  assert.equal(decision.decidedAt, "2026-12-28T12:00:00.000Z");
  assert.equal(decision.analystId, undefined);
});

test("rejects over-posting, invalid decisions and duplicate target omissions", async () => {
  const { handlers, calls } = harness();
  for (const body of [
    { expectedRevision: 1, itemId: "item-12345678", decision: "accept-as-lead", rationale: "Valid rationale.", actorId: "attacker" },
    { expectedRevision: 1, itemId: "item-12345678", decision: "mark-duplicate", rationale: "Valid rationale." },
    { expectedRevision: 0, itemId: "item-12345678", decision: "dismiss", rationale: "Valid rationale." },
  ]) {
    const res = response();
    await handlers.decide({ params: { workspaceId, investigationId }, body }, res);
    assert.equal(res.statusCode, 400);
  }
  assert.equal(calls.length, 0);
});

test("maps optimistic concurrency conflicts without exposing database details", async () => {
  const { handlers } = harness();
  const state = new Error("revision changed");
  state.code = "REVISION_CONFLICT";
  const conflictHarness = createIntelligenceHandlers({
    repository: { async load() { return null; }, async decide() { throw state; } },
    resolveWorkspaceRequest: async () => ({ ok: true, context }),
  });
  const res = response();
  await conflictHarness.decide({
    params: { workspaceId, investigationId },
    body: { expectedRevision: 2, itemId: "source-a:item-1", decision: "dismiss", rationale: "Out of scope." },
  }, res);
  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.payload, { error: "revision_conflict" });
  assert.equal(typeof handlers.get, "function");
});
