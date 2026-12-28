import assert from "node:assert/strict";
import test from "node:test";
import { createResearchHandlers } from "./research-handlers.mjs";

const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const investigationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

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

function harness({ decision = { ok: true, context: Object.freeze({ actorId: "actor-1", workspaceId, role: "investigator" }) } } = {}) {
  const calls = [];
  const repository = {
    async listInvestigations(input) { calls.push({ method: "list", input }); return { items: [], nextCursor: null }; },
    async create(input) { calls.push({ method: "create", input }); return input.record; },
    async get(input) { calls.push({ method: "get", input }); return { id: investigationId, type: "investigation", workspaceId, investigationId, title: "Case", referenceCode: "CF-1", createdAt: "2026-12-28T00:00:00.000Z", updatedAt: "2026-12-28T00:00:00.000Z", createdBy: "actor-1", updatedBy: "actor-1", revision: 1 }; },
  };
  const resolveWorkspaceRequest = async (input) => { calls.push({ method: "authorize", input }); return decision; };
  return { calls, handlers: createResearchHandlers({ repository, resolveWorkspaceRequest }) };
}

test("lists investigations through trusted workspace authorization with bounded pagination", async () => {
  const { handlers, calls } = harness();
  const res = response();
  await handlers.list({ params: { workspaceId }, query: { limit: "25" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.data.items.length, 0);
  assert.match(res.headers["cache-control"], /no-store/);
  assert.equal(calls[0].input.workspaceId, workspaceId);
  assert.equal(calls[0].input.action, "investigation.read");
  assert.equal(calls[1].input.limit, 25);
});

test("does not query the repository when workspace membership is denied", async () => {
  const { handlers, calls } = harness({ decision: { ok: false, status: 403, error: "forbidden" } });
  const res = response();
  await handlers.list({ params: { workspaceId }, query: {} }, res);
  assert.equal(res.statusCode, 403);
  assert.deepEqual(res.payload, { error: "forbidden" });
  assert.equal(calls.length, 1);
});

test("creates a server-identified draft investigation and ignores no untrusted fields", async () => {
  const { handlers, calls } = harness();
  const res = response();
  await handlers.create({ params: { workspaceId }, body: { title: "  Procurement review  ", description: "Initial scope" } }, res);
  assert.equal(res.statusCode, 201);
  const record = calls.find((call) => call.method === "create").input.record;
  assert.equal(record.title, "Procurement review");
  assert.equal(record.description, "Initial scope");
  assert.equal(record.type, "investigation");
  assert.equal(record.id, record.investigationId);
  assert.match(record.referenceCode, /^CF-\d{4}-[0-9A-F]{8}$/);
  assert.equal(record.status, "draft");
  assert.equal(record.revision, 1);
  assert.equal(calls[0].input.action, "investigation.create");
});

test("rejects over-posted or invalid investigation input before authorization", async () => {
  const { handlers, calls } = harness();
  const res = response();
  await handlers.create({ params: { workspaceId }, body: { title: "Private", role: "owner" } }, res);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.payload, { error: "invalid_investigation" });
  assert.equal(calls.length, 0);
});

test("rejects malformed investigation IDs before resolving workspace context", async () => {
  const { handlers, calls } = harness();
  const res = response();
  await handlers.get({ params: { workspaceId, investigationId: "not-a-uuid" } }, res);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.payload, { error: "invalid_investigation_id" });
  assert.equal(calls.length, 0);
});
test("fetches a single investigation within the requested workspace context", async () => {
  const { handlers, calls } = harness();
  const res = response();
  await handlers.get({ params: { workspaceId, investigationId } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.data.id, investigationId);
  assert.equal(calls[0].input.action, "investigation.read");
  assert.equal(calls[1].input.investigationId, investigationId);
  assert.equal(calls[1].input.id, investigationId);
});
