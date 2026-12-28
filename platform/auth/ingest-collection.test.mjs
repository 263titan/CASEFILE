import assert from "node:assert/strict";
import test from "node:test";
import { createCollectionIngestionService } from "./ingest-collection.mjs";

const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const investigationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const context = Object.freeze({
  actorId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  workspaceId,
  role: "reviewer",
  action: "intelligence.ingest",
});

function snapshot() {
  const generatedAt = "2026-12-28T12:00:00.000Z";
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
      title: "Public reporting describes a cyber incident",
      summary: "Unverified public reporting.",
      url: "https://publisher.example.test/report",
      publishedAt: null,
      collectedAt: generatedAt,
      tags: ["incident"],
      assessment: "unverified",
      provenance: {
        method: "public-feed",
        feedUrl: "https://publisher.example.test/rss",
        publisher: "Publisher",
      },
    }],
    correlationSuggestions: [],
    errors: [],
  };
}

test("ingests a validated snapshot only after server-side workspace membership authorization", async () => {
  const calls = [];
  const repository = {
    async ingest(input) {
      calls.push({ method: "ingest", input });
      return {
        workspaceId,
        investigationId,
        revision: 3,
        snapshot: input.snapshot,
      };
    },
  };
  const resolveWorkspaceRequest = async (input) => {
    calls.push({ method: "authorize", input });
    return { ok: true, context };
  };
  const ingest = createCollectionIngestionService({ repository, resolveWorkspaceRequest });
  const result = await ingest({ workspaceId, investigationId, snapshot: snapshot() });
  assert.deepEqual(result, {
    workspaceId,
    investigationId,
    revision: 3,
    generatedAt: "2026-12-28T12:00:00.000Z",
    itemCount: 1,
    sourceCount: 1,
  });
  assert.equal(calls[0].input.action, "intelligence.ingest");
  assert.equal(calls[1].input.context, context);
  assert.equal(calls[1].input.investigationId, investigationId);
});

test("does not write collection data when the worker lacks workspace membership", async () => {
  let writes = 0;
  const ingest = createCollectionIngestionService({
    repository: { async ingest() { writes += 1; } },
    resolveWorkspaceRequest: async () => ({ ok: false, status: 403, error: "forbidden" }),
  });
  await assert.rejects(
    ingest({ workspaceId, investigationId, snapshot: snapshot() }),
    (error) => error.code === "FORBIDDEN",
  );
  assert.equal(writes, 0);
});

test("rejects malformed scope and invalid snapshots before authorization", async () => {
  let authorizations = 0;
  const ingest = createCollectionIngestionService({
    repository: { async ingest() { throw new Error("must not be called"); } },
    resolveWorkspaceRequest: async () => { authorizations += 1; return { ok: true, context }; },
  });
  await assert.rejects(
    ingest({ workspaceId: "not-a-uuid", investigationId, snapshot: snapshot() }),
    (error) => error.code === "INVALID_SCOPE",
  );
  const invalid = snapshot();
  invalid.items[0].url = "http://unsafe.example.test/report";
  await assert.rejects(ingest({ workspaceId, investigationId, snapshot: invalid }));
  assert.equal(authorizations, 0);
});
