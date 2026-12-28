import assert from "node:assert/strict";
import test from "node:test";
import { createWorkspaceRequestContext } from "../security/request-context.mjs";
import { createPostgresAIInvestigationRepository } from "./postgres-ai-investigator-adapter.mjs";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";
const findingId = "33333333-3333-4333-8333-333333333333";

async function context() {
  const resolve = createWorkspaceRequestContext({
    verifySession: async () => ({ userId: actorId }),
    loadMembership: async () => ({ userId: actorId, workspaceId, role: "investigator", status: "active" }),
  });
  return (await resolve({ request: {}, workspaceId, action: "investigation.update" })).context;
}

function fixture() {
  return {
    record: {
      id: findingId, workspaceId, investigationId: "case-1", actorId,
      model: "approved-model", evidenceGeneratedAt: "2026-12-29T09:00:00.000Z",
      evidenceCount: 2, findings: { schemaVersion: 1, claims: [] },
      status: "human-review-required", createdAt: "2026-12-29T10:00:00.000Z",
    },
    auditEvent: {
      eventType: "ai.investigation.completed", targetId: findingId,
      occurredAt: "2026-12-29T10:00:00.000Z", details: { evidenceCount: 2 },
    },
  };
}

function poolHarness({ auditFailure = false } = {}) {
  const calls = [];
  const client = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (auditFailure && sql.includes("INSERT INTO casefile_audit_events")) {
        throw Object.assign(new Error("audit unavailable"), { code: "XX000" });
      }
      if (sql.includes("INSERT INTO casefile_ai_investigation_findings")) {
        const [id, workspace_id, investigation_id, actor_id, model_id,
          evidence_generated_at, evidence_count, findings, status, created_at] = values;
        return { rows: [{
          id, workspace_id, investigation_id, actor_id, model_id,
          evidence_generated_at, evidence_count, findings: JSON.parse(findings),
          status, created_at,
        }] };
      }
      return { rows: [] };
    },
    release() { calls.push({ release: true }); },
  };
  return {
    calls,
    pool: { async connect() { return client; } },
  };
}

test("persists finding and audit event in one actor-scoped transaction", async () => {
  const h = poolHarness();
  const repository = createPostgresAIInvestigationRepository({ pool: h.pool });
  const f = fixture();
  const saved = await repository.persist({
    context: await context(), investigationId: "case-1", ...f,
  });
  assert.equal(saved.id, findingId);
  assert.equal(saved.status, "human-review-required");
  assert.equal(h.calls.filter((c) => c.sql?.includes("INSERT INTO casefile_")).length, 2);
  assert.ok(h.calls.some((call) => call.sql === "COMMIT"));
});

test("rolls back the finding when append-only audit persistence fails", async () => {
  const h = poolHarness({ auditFailure: true });
  const repository = createPostgresAIInvestigationRepository({ pool: h.pool });
  await assert.rejects(repository.persist({
    context: await context(), investigationId: "case-1", ...fixture(),
  }), /audit unavailable/);
  assert.ok(h.calls.some((call) => call.sql === "ROLLBACK"));
});

test("rejects browser-forged workspace and actor context before opening a connection", async () => {
  const h = poolHarness();
  const repository = createPostgresAIInvestigationRepository({ pool: h.pool });
  await assert.rejects(repository.persist({
    context: { workspaceId, actorId }, investigationId: "case-1", ...fixture(),
  }), { code: "INVALID_REQUEST_CONTEXT" });
  assert.equal(h.calls.length, 0);
});

test("rejects a finding whose actor or workspace differs from trusted context", async () => {
  const h = poolHarness();
  const repository = createPostgresAIInvestigationRepository({ pool: h.pool });
  const f = fixture();
  f.record.actorId = "44444444-4444-4444-8444-444444444444";
  await assert.rejects(repository.persist({
    context: await context(), investigationId: "case-1", ...f,
  }), { code: "INVALID_INPUT" });
  assert.equal(h.calls.length, 0);
});
