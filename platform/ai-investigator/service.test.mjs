import assert from "node:assert/strict";
import test from "node:test";
import { createWorkspaceRequestContext } from "../security/request-context.mjs";
import { createAuthenticatedAIInvestigator } from "./service.mjs";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";

function makeSnapshot() {
  return {
    schemaVersion: 1,
    generatedAt: "2026-12-22T12:00:00.000Z",
    collector: { name: "CASEFILE", version: "1.0.0", scope: "curated-public-sources-only" },
    summary: { sourcesAttempted: 1, sourcesSucceeded: 1, itemsCollected: 1, correlationCandidates: 0, errors: 0 },
    sources: [{ sourceId: "source-a", status: "ok", count: 1, httpStatus: 200, durationMs: 5, responseBytes: 50 }],
    items: [{
      id: "source-a:item-1", sourceId: "source-a", title: "Public incident report",
      url: "https://example.test/report", publishedAt: null,
      collectedAt: "2026-12-22T12:00:00.000Z", tags: ["incident"],
      assessment: "unverified", provenance: { method: "public-feed", feedUrl: "https://example.test/feed", publisher: "Example" },
    }],
    correlationSuggestions: [], errors: [],
  };
}

async function trustedContext(role = "investigator") {
  const resolve = createWorkspaceRequestContext({
    verifySession: async () => ({ userId: actorId }),
    loadMembership: async () => ({ userId: actorId, workspaceId, role, status: "active" }),
  });
  const result = await resolve({ request: {}, workspaceId, action: "investigation.update" });
  return result.context;
}

function harness({ role = "investigator", gatewayStatus = "allow", modelContent } = {}) {
  const calls = { persisted: null, loaded: 0, messages: null };
  const service = createAuthenticatedAIInvestigator({
    intelligenceRepository: {
      async load() { calls.loaded += 1; return { snapshot: makeSnapshot() }; },
    },
    safetyGateway: {
      async chat(request) {
        calls.messages = request.messages;
        return gatewayStatus === "allow"
          ? { status: "allow", response: { content: modelContent ?? JSON.stringify({
            summary: "One source reports an incident; independent corroboration is absent.",
            claims: [{ statement: "A public report describes an incident.", status: "unverified", supportedBy: ["source-a:item-1"], challengedBy: [] }],
          }), model: "test-model" } }
          : { status: gatewayStatus, response: null };
      },
    },
    findingsRepository: {
      async persist(input) { calls.persisted = input; return input.record; },
    },
    idFactory: () => "interaction-123",
    clock: () => "2026-12-29T10:00:00.000Z",
  });
  return { service, calls, role };
}

test("loads evidence through the scoped repository, gates model output and persists validated findings with audit", async () => {
  const { service, calls } = harness();
  const result = await service.investigate({
    context: await trustedContext(), investigationId: "investigation-1", model: "approved-model",
  });
  assert.equal(calls.loaded, 1);
  assert.match(calls.messages[1].content, /source-a:item-1/);
  assert.equal(result.status, "human-review-required");
  assert.equal(calls.persisted.auditEvent.eventType, "ai.investigation.completed");
  assert.equal(calls.persisted.record.findings.claims[0].supportedBy[0], "source-a:item-1");
});

test("rejects untrusted workspace context before loading evidence", async () => {
  const { service, calls } = harness();
  await assert.rejects(service.investigate({
    context: { actorId, workspaceId, role: "investigator" },
    investigationId: "investigation-1", model: "approved-model",
  }), { code: "INVALID_REQUEST_CONTEXT" });
  assert.equal(calls.loaded, 0);
});

test("holds findings when the safety gateway does not allow the interaction", async () => {
  const { service, calls } = harness({ gatewayStatus: "review" });
  await assert.rejects(service.investigate({
    context: await trustedContext(), investigationId: "investigation-1", model: "approved-model",
  }), { code: "AI_SAFETY_HOLD" });
  assert.equal(calls.persisted, null);
});

test("rejects model output with invented evidence references before persistence", async () => {
  const { service, calls } = harness({
    modelContent: JSON.stringify({
      summary: "Unsupported report.",
      claims: [{ statement: "Invented claim", status: "supported", supportedBy: ["not-in-manifest"], challengedBy: [] }],
    }),
  });
  await assert.rejects(service.investigate({
    context: await trustedContext(), investigationId: "investigation-1", model: "approved-model",
  }), { code: "UNKNOWN_EVIDENCE_REFERENCE" });
  assert.equal(calls.persisted, null);
});

test("does not allow reader role to invoke the model", async () => {
  const { service, calls } = harness({ role: "reader" });
  await assert.rejects(service.investigate({
    context: await trustedContext("reader"), investigationId: "investigation-1", model: "approved-model",
  }), { code: "INVALID_REQUEST_CONTEXT" });
  assert.equal(calls.loaded, 0);
});
