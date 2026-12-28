import assert from "node:assert/strict";
import test from "node:test";
import { createIntelligenceHttpService } from "./http-service.mjs";

const context = Object.freeze({ actorId: "verified-user", workspaceId: "workspace-a", role: "reviewer" });
const state = Object.freeze({ revision: 2, reviewQueue: { entries: [] } });
const url = "https://casefile.example/api/workspaces/workspace-a/investigations/case-001/intelligence";

function service(overrides = {}) {
  const calls = [];
  const handler = createIntelligenceHttpService({
    resolveWorkspaceRequest: async (input) => {
      calls.push({ resolver: input });
      return { ok: true, context };
    },
    repository: {
      async load(input) { calls.push({ load: input }); return state; },
      async decide(input) { calls.push({ decide: input }); return state; },
    },
    clock: () => new Date("2026-12-28T12:00:00.000Z"),
    ...overrides,
  });
  return { handler, calls };
}

test("requires a trusted resolver and repository", () => {
  assert.throws(() => createIntelligenceHttpService(), TypeError);
});

test("GET resolves read permission and never accepts identity from query parameters", async () => {
  const { handler, calls } = service();
  const response = await handler(new Request(url + "?actorId=attacker&role=owner", { headers: { cookie: "session" } }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.equal(calls[0].resolver.action, "review.read");
  assert.equal(calls[1].load.context, context);
  assert.equal(calls[1].load.investigationId, "case-001");
  assert.equal((await response.json()).data.revision, 2);
});

test("POST requires same-origin JSON and resolves reviewer permission", async () => {
  const { handler, calls } = service();
  const body = { expectedRevision: 1, itemId: "source:item", decision: "dismiss", rationale: "Not relevant." };
  const response = await handler(new Request(url + "/decisions", {
    method: "POST", headers: { origin: "https://casefile.example", "content-type": "application/json", cookie: "session" },
    body: JSON.stringify(body),
  }));
  assert.equal(response.status, 200);
  assert.equal(calls[0].resolver.action, "review.decide");
  assert.equal(calls[1].decide.context, context);
  assert.equal(calls[1].decide.decidedAt, "2026-12-28T12:00:00.000Z");
  assert.equal("actorId" in calls[1].decide, false);
});

test("rejects cross-origin writes before authentication or mutation", async () => {
  let resolutions = 0;
  const { handler } = service({ resolveWorkspaceRequest: async () => { resolutions += 1; return { ok: true, context }; } });
  const response = await handler(new Request(url + "/decisions", {
    method: "POST", headers: { origin: "https://attacker.example", "content-type": "application/json" },
    body: JSON.stringify({}),
  }));
  assert.equal(response.status, 403);
  assert.equal(resolutions, 0);
});

test("fails closed for unauthenticated and unavailable membership resolution", async () => {
  for (const result of [{ ok: false, status: 401, error: "unauthenticated" }, { ok: false, status: 503, error: "membership_unavailable" }]) {
    const { handler } = service({ resolveWorkspaceRequest: async () => result });
    const response = await handler(new Request(url));
    assert.equal(response.status, result.status);
    assert.equal((await response.json()).error, result.error);
  }
});

test("rejects malformed bodies and client-supplied identity or timestamp fields", async () => {
  const { handler, calls } = service();
  for (const body of [
    "{",
    JSON.stringify({ expectedRevision: 1, itemId: "x", decision: "dismiss", rationale: "x", actorId: "attacker" }),
    JSON.stringify({ expectedRevision: 0, itemId: "x", decision: "dismiss", rationale: "x" }),
  ]) {
    const response = await handler(new Request(url + "/decisions", {
      method: "POST", headers: { origin: "https://casefile.example", "content-type": "application/json" }, body,
    }));
    assert.equal(response.status, 400);
  }
  assert.equal(calls.filter((call) => call.decide).length, 0);
});

test("maps optimistic conflicts without leaking database details", async () => {
  const { handler } = service({ repository: {
    async load() { return state; },
    async decide() { throw Object.assign(new Error("database host secret"), { code: "REVISION_CONFLICT" }); },
  } });
  const response = await handler(new Request(url + "/decisions", {
    method: "POST", headers: { origin: "https://casefile.example", "content-type": "application/json" },
    body: JSON.stringify({ expectedRevision: 1, itemId: "source:item", decision: "dismiss", rationale: "Duplicate." }),
  }));
  assert.equal(response.status, 409);
  assert.equal((await response.text()).includes("database host secret"), false);
});
