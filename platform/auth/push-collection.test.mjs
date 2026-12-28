import assert from "node:assert/strict";
import test from "node:test";
import { pushCollectionSnapshot } from "./push-collection.mjs";

const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const investigationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const token = "s".repeat(64);

function snapshot() {
  const generatedAt = "2026-12-28T12:00:00.000Z";
  return {
    schemaVersion: 1,
    generatedAt,
    collector: { name: "CASEFILE public intelligence intake", version: "1.1.0", scope: "curated-public-sources-only" },
    summary: { sourcesAttempted: 1, sourcesSucceeded: 1, itemsCollected: 1, correlationCandidates: 0, errors: 0 },
    sources: [{ sourceId: "source-a", status: "ok", count: 1, httpStatus: 200, durationMs: 25, responseBytes: 512 }],
    items: [{
      id: "source-a:item-1", sourceId: "source-a", title: "Public reporting describes a cyber incident",
      summary: "Unverified public reporting.", url: "https://publisher.example.test/report",
      publishedAt: null, collectedAt: generatedAt, tags: ["incident"], assessment: "unverified",
      provenance: { method: "public-feed", feedUrl: "https://publisher.example.test/rss", publisher: "Publisher" },
    }],
    correlationSuggestions: [],
    errors: [],
  };
}

test("sends a validated snapshot to the configured private runtime", async () => {
  let request;
  const result = await pushCollectionSnapshot({
    snapshot: snapshot(), runtimeUrl: "https://private.casefile.example",
    ingestionSecret: token, workspaceId, investigationId,
    fetchImpl: async (url, options) => {
      request = { url: String(url), options };
      return { ok: true, async json() { return { data: {
        workspaceId, investigationId, revision: 7, itemCount: 1, sourceCount: 1,
        generatedAt: "2026-12-28T12:00:00.000Z",
      } }; } };
    },
  });
  assert.equal(request.url, "https://private.casefile.example/internal/collections/ingest");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers.authorization, "Bearer " + token);
  assert.equal(JSON.parse(request.options.body).workspaceId, workspaceId);
  assert.equal(result.revision, 7);
  assert.equal(result.itemCount, 1);
  assert.doesNotMatch(JSON.stringify(result), /snapshot/);
});

test("rejects insecure runtime origins, weak tokens and invalid target identifiers", async () => {
  const base = {
    snapshot: snapshot(), runtimeUrl: "https://private.casefile.example",
    ingestionSecret: token, workspaceId, investigationId,
    fetchImpl: async () => { throw new Error("network must not be called"); },
  };
  await assert.rejects(pushCollectionSnapshot({ ...base, runtimeUrl: "http://private.casefile.example" }), (error) => error.code === "INVALID_RUNTIME_URL");
  await assert.rejects(pushCollectionSnapshot({ ...base, ingestionSecret: "short" }), (error) => error.code === "INVALID_CONFIGURATION");
  await assert.rejects(pushCollectionSnapshot({ ...base, workspaceId: "invalid" }), (error) => error.code === "INVALID_CONFIGURATION");
});

test("rejects invalid snapshots before sending any request", async () => {
  let requests = 0;
  const invalid = snapshot();
  invalid.items[0].url = "http://unsafe.example.test/report";
  await assert.rejects(pushCollectionSnapshot({
    snapshot: invalid, runtimeUrl: "https://private.casefile.example",
    ingestionSecret: token, workspaceId, investigationId,
    fetchImpl: async () => { requests += 1; throw new Error("must not call"); },
  }));
  assert.equal(requests, 0);
});

test("fails closed on unsuccessful private runtime responses", async () => {
  await assert.rejects(pushCollectionSnapshot({
    snapshot: snapshot(), runtimeUrl: "https://private.casefile.example",
    ingestionSecret: token, workspaceId, investigationId,
    fetchImpl: async () => ({ ok: false, status: 403 }),
  }), (error) => error.code === "PRIVATE_INGESTION_HTTP_403");
});
