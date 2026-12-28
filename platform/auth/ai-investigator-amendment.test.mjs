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
  const db = pool || { async connect() { return { async query(sql, values) { calls.push({ sql, values }); if (sql.startsWith("SELECT f.id")) return { rows: [] }; if (sql.startsWith("SELECT id, findings FROM casefile_ai_investigation_findings")) return { rows: [{ id: findingId, findings: { summary: "Original summary", claims: [] } }] }; if (sql.includes("RETURNING id, decision")) return { rows: [{ id: findingId, decision: values[4] }] }; return { rows: [] }; }, release() {} }; } };
  const handlers = createAIInvestigatorHandlers({
    pool: db, resolveWorkspaceRequest: async ({ action }) => ({ ok: authorized, status: authorized ? 200 : 403, error: "forbidden", context, action }),
    intelligenceRepository: { async load() { return { snapshot: { schemaVersion: 1 } }; } },
    runtime: null, model: null, evaluateSignals: null, evaluatorId: null,
  });
  return { handlers, calls };
}
