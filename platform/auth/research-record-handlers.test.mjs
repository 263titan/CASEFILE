import assert from "node:assert/strict";
import test from "node:test";
import { createResearchRecordHandlers } from "./research-record-handlers.mjs";

const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const investigationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const sourceId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const claimId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function response() {
  return {
    headers: {},
    statusCode: 200,
    payload: null,
    set(values) { Object.assign(this.headers, values); return this; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.payload = value; return this; },
  };
}

function harness({ decision = { ok: true, context: Object.freeze({ actorId: "actor-1", workspaceId, role: "investigator" }) }, missingIds = [] } = {}) {
  const calls = [];
  const repository = {
    async get(input) {
      calls.push({ method: "get", input });
      if (missingIds.includes(input.id)) {
        const error = new Error("not found in investigation");
        error.code = "RESOURCE_NOT_FOUND";
        throw error;
      }
      return { id: input.id, type: input.type, investigationId, workspaceId };
    },
    async list(input) {
      calls.push({ method: "list", input });
      return { items: [], nextCursor: null };
    },
    async create(input) {
      calls.push({ method: "create", input });
      return input.record;
    },
  };
  const resolveWorkspaceRequest = async (input) => {
    calls.push({ method: "authorize", input });
    return decision;
  };
  return { calls, handlers: createResearchRecordHandlers({ repository, resolveWorkspaceRequest }) };
}

test("lists sources only after parent investigation and workspace authorization", async () => {
  const { handlers, calls } = harness();
  const res = response();
  await handlers.listSource({ params: { workspaceId, investigationId }, query: { limit: "30" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(calls[0].input.action, "source.read");
  assert.equal(calls[1].input.type, "investigation");
  assert.equal(calls[2].input.type, "source");
  assert.equal(calls[2].input.limit, 30);
  assert.match(res.headers["cache-control"], /no-store/);
});

test("creates a source record with strict URL and source type validation", async () => {
  const { handlers, calls } = harness();
  const res = response();
  await handlers.createSource({
    params: { workspaceId, investigationId },
    body: { title: "Public filing", sourceType: "document", url: "https://example.org/filing", description: "Registry record" },
  }, res);
  assert.equal(res.statusCode, 201);
  const record = calls.find((call) => call.method === "create").input.record;
  assert.equal(record.type, "source");
  assert.equal(record.investigationId, investigationId);
  assert.equal(record.title, "Public filing");
  assert.equal(record.url, "https://example.org/filing");
  assert.equal(record.sourceType, "document");
  assert.match(record.id, /^[0-9a-f-]{36}$/i);
});

test("rejects unsafe source URLs and over-posted source fields", async () => {
  const { handlers, calls } = harness();
  const unsafe = response();
  await handlers.createSource({ params: { workspaceId, investigationId }, body: { title: "Unsafe", sourceType: "web", url: "javascript:alert(1)" } }, unsafe);
  assert.equal(unsafe.statusCode, 400);
  const credentialUrl = response();
  await handlers.createSource({ params: { workspaceId, investigationId }, body: { title: "Credential URL", sourceType: "web", url: "https://analyst:secret@example.org/private" } }, credentialUrl);
  assert.equal(credentialUrl.statusCode, 400);
  const overPosted = response();
  await handlers.createSource({ params: { workspaceId, investigationId }, body: { title: "Forged", sourceType: "web", createdBy: "attacker" } }, overPosted);
  assert.equal(overPosted.statusCode, 400);
  assert.equal(calls.length, 0);
});

test("creates claims as unverified unless an explicit assessment is supplied", async () => {
  const { handlers, calls } = harness();
  const res = response();
  await handlers.createClaim({ params: { workspaceId, investigationId }, body: { text: "The filing records a transfer." } }, res);
  assert.equal(res.statusCode, 201);
  const record = calls.find((call) => call.method === "create").input.record;
  assert.equal(record.type, "claim");
  assert.equal(record.text, "The filing records a transfer.");
  assert.equal(record.assessment, "unverified");
});

test("cannot mark a newly created claim verified before evidence review", async () => {
  const { handlers, calls } = harness();
  const res = response();
  await handlers.createClaim({ params: { workspaceId, investigationId }, body: { text: "Uncorroborated claim", assessment: "verified" } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(calls.some((call) => call.method === "create"), false);
});
test("evidence creation verifies both referenced records belong to the investigation", async () => {
  const { handlers, calls } = harness();
  const res = response();
  await handlers.createEvidence({
    params: { workspaceId, investigationId },
    body: { claimId, sourceId, relationship: "supports", excerpt: "Relevant passage", locator: "Page 4" },
  }, res);
  assert.equal(res.statusCode, 201);
  const record = calls.find((call) => call.method === "create").input.record;
  assert.equal(record.type, "evidence");
  assert.equal(record.claimId, claimId);
  assert.equal(record.sourceId, sourceId);
  assert.equal(record.relationship, "supports");
  assert.equal(calls.filter((call) => call.method === "get").length, 3);
});

test("rejects evidence references outside the investigation", async () => {
  const { handlers, calls } = harness({ missingIds: [claimId] });
  const res = response();
  await handlers.createEvidence({
    params: { workspaceId, investigationId },
    body: { claimId, sourceId, relationship: "supports", excerpt: "Cross-investigation evidence" },
  }, res);
  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.payload, { error: "record_not_found" });
  assert.equal(calls.some((call) => call.method === "create"), false);
});

test("denies source and claim access without active workspace membership", async () => {
  const { handlers, calls } = harness({ decision: { ok: false, status: 403, error: "forbidden" } });
  const res = response();
  await handlers.listClaim({ params: { workspaceId, investigationId }, query: {} }, res);
  assert.equal(res.statusCode, 403);
  assert.deepEqual(res.payload, { error: "forbidden" });
  assert.equal(calls.length, 1);
});
