import assert from "node:assert/strict";
import test from "node:test";
import { createAIInvestigatorHandlers } from "./ai-investigator-handlers.mjs";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const investigationId = "22222222-2222-4222-8222-222222222222";
const findingId = "33333333-3333-4333-8333-333333333333";
const context = Object.freeze({ actorId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", workspaceId, role: "reviewer", requestId: "request-1" });
function res() {
  return { statusCode: 200, payload: null, headers: {}, set(value) { Object.assign(this.headers, value); return this; }, status(value) { this.statusCode = value; return this; }, json(value) { this.payload = value; return this; } };
}
function harness({ authorized = true, pool } = {}) {
  const calls = [];
  const db = pool || { async connect() { return { async query(sql, values) { calls.push({ sql, values }); if (sql.startsWith("SELECT f.id")) return { rows: [] }; if (sql.startsWith("SELECT id, findings FROM casefile_ai_investigation_findings")) return { rows: [{ id: findingId }] }; if (sql.includes("RETURNING id, decision")) return { rows: [{ id: findingId, decision: values[4] }] }; return { rows: [] }; }, release() {} }; } };
  const handlers = createAIInvestigatorHandlers({
    pool: db, resolveWorkspaceRequest: async ({ action }) => ({ ok: authorized, status: authorized ? 200 : 403, error: "forbidden", context, action }),
    intelligenceRepository: { async load() { return { snapshot: { schemaVersion: 1 } }; } },
    runtime: null, model: null, evaluateSignals: null, evaluatorId: null,
  });
  return { handlers, calls };
}
test("AI generation fails closed until both runtime and trusted evaluator are configured", async () => {
  const { handlers } = harness();
  const response = res();
  await handlers.run({ params: { workspaceId, investigationId } }, response);
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.payload, { error: "ai_runtime_not_configured" });
});
test("findings API checks workspace authorization before querying tenant data", async () => {
  const { handlers, calls } = harness({ authorized: false });
  const response = res();
  await handlers.list({ params: { workspaceId, investigationId } }, response);
  assert.equal(response.statusCode, 403);
  assert.equal(calls.length, 0);
});
test("review API rejects malformed and over-posted analyst decisions", async () => {
  const { handlers, calls } = harness();
  const response = res();
  await handlers.review({ params: { workspaceId, investigationId, findingId }, body: { decision: "accept", rationale: "ok", actorId: context.actorId } }, response);
  assert.equal(response.statusCode, 400);
  assert.equal(calls.length, 0);
});
test("review API derives actor from trusted workspace context and commits the ledger", async () => {
  const { handlers, calls } = harness();
  const response = res();
  await handlers.review({ params: { workspaceId, investigationId, findingId }, body: { decision: "accept", rationale: "Independently checked the cited source." } }, response);
  assert.equal(response.statusCode, 201);
  assert.equal(calls.some((call) => call.sql === "COMMIT"), true);
  assert.equal(calls.some((call) => call.sql.includes("set_config")), true);
  const insert = calls.find((call) => call.sql.startsWith("INSERT INTO casefile_ai_investigation_reviews"));
  assert.equal(insert.values[3], context.actorId);
  assert.equal(insert.values[4], "accept");
});
