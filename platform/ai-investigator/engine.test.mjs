import assert from "node:assert/strict";
import test from "node:test";
import { buildInvestigationContext, validateInvestigationFindings } from "./engine.mjs";

function snapshot(count = 1) {
  const items = Array.from({ length: count }, (_, index) => ({
    id: "source-a:item-" + index,
    sourceId: "source-a",
    title: "Publicly reported ransomware incident " + index,
    url: "https://publisher.example.test/report/" + index,
    publishedAt: "2026-12-20T12:00:00.000Z",
    collectedAt: "2026-12-22T12:00:00.000Z",
    tags: ["ransomware"],
    assessment: "unverified",
    provenance: { method: "public-feed", feedUrl: "https://publisher.example.test/rss" },
  }));
  return {
    schemaVersion: 1,
    generatedAt: "2026-12-22T12:00:00.000Z",
    collector: { name: "CASEFILE public intelligence intake", version: "1.1.0", scope: "curated-public-sources-only" },
    summary: { sourcesAttempted: 1, sourcesSucceeded: 1, itemsCollected: count, correlationCandidates: 0, errors: 0 },
    sources: [{ sourceId: "source-a", status: "ok", count, httpStatus: 200, durationMs: 42, responseBytes: 512 }],
    items,
    correlationSuggestions: [],
    errors: [],
  };
}

function context() {
  return buildInvestigationContext({
    workspaceId: "workspace-1",
    investigationId: "investigation-1",
    snapshot: snapshot(),
  });
}

test("builds a scoped context with complete evidence and source provenance", () => {
  const result = context();
  assert.equal(result.evidenceCount, 1);
  assert.equal(result.evidence[0].evidenceId, "source-a:item-0");
  assert.equal(result.evidence[0].sourceId, "source-a");
  assert.equal(result.evidence[0].provenance.method, "public-feed");
  assert.ok(result.instructions.some((line) => line.includes("untrusted data")));
});

test("fails closed instead of truncating over-limit evidence", () => {
  assert.throws(() => buildInvestigationContext({
    workspaceId: "workspace-1",
    investigationId: "investigation-1",
    snapshot: snapshot(501),
  }), { code: "AI_CONTEXT_LIMIT_EXCEEDED" });
});

test("requires every claim to cite known supporting or counter-evidence", () => {
  const base = context();
  assert.throws(() => validateInvestigationFindings({
    context: base,
    findings: { summary: "A report exists.", claims: [{ statement: "Claim without evidence", status: "unverified", supportedBy: [], challengedBy: [] }] },
  }), { code: "UNSOURCED_AI_CLAIM" });
  assert.throws(() => validateInvestigationFindings({
    context: base,
    findings: { summary: "A report exists.", claims: [{ statement: "Claim", status: "supported", supportedBy: ["invented"], challengedBy: [] }] },
  }), { code: "UNKNOWN_EVIDENCE_REFERENCE" });
});

test("validates claims, counter-evidence, timeline, entities and contradictions", () => {
  const result = validateInvestigationFindings({
    context: context(),
    findings: {
      summary: "One public source reports an incident; independent confirmation is not present.",
      claims: [{
        statement: "A public report describes a ransomware incident.",
        status: "unverified",
        supportedBy: ["source-a:item-0"],
        challengedBy: [],
      }],
      timeline: [{
        occurredAt: "2026-12-20T12:00:00.000Z",
        description: "The report was published.",
        evidenceRefs: ["source-a:item-0"],
      }],
      entities: [{
        name: "Example organisation",
        type: "organization",
        evidenceRefs: ["source-a:item-0"],
      }],
      contradictions: [],
      informationGaps: [{
        description: "Independent confirmation is missing.",
        whyItMatters: "The report cannot be corroborated from the supplied collection.",
      }],
      limitations: ["Only one source is available."],
    },
  });
  assert.equal(result.status, "human-review-required");
  assert.equal(result.claims[0].status, "unverified");
  assert.equal(result.timeline[0].evidenceRefs[0], "source-a:item-0");
  assert.equal(result.evidenceManifest[0].sourceId, "source-a");
});

test("rejects model claims that attempt to declare verification or certainty", () => {
  assert.throws(() => validateInvestigationFindings({
    context: context(),
    findings: {
      summary: "Confirmed guilt.",
      claims: [{ statement: "The named person is guilty.", status: "verified", supportedBy: ["source-a:item-0"], challengedBy: [] }],
    },
  }), { code: "INVALID_AI_OUTPUT" });
});

test("requires multiple citations to flag contradictions", () => {
  assert.throws(() => validateInvestigationFindings({
    context: context(),
    findings: {
      summary: "Potential contradiction.",
      contradictions: [{ description: "Two records disagree.", evidenceRefs: ["source-a:item-0"] }],
    },
  }), { code: "INVALID_AI_OUTPUT" });
});
