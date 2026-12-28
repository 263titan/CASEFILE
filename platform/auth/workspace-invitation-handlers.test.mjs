import assert from "node:assert/strict";
import test from "node:test";
import { createWorkspaceInvitationHandlers } from "./workspace-invitation-handlers.mjs";

const base = "https://private.casefile.example";
const workspaceId = "11111111-1111-4111-8111-111111111111";
const token = "a".repeat(43);

function response() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    redirectCode: null,
    redirectUrl: null,
    set(name, value) { this.headers[name] = value; return this; },
    status(value) { this.statusCode = value; return this; },
    send(value) { this.body = value; return this; },
    json(value) { this.body = value; return this; },
    redirect(code, url) { this.redirectCode = code; this.redirectUrl = url; return this; },
  };
}
function request({ origin = base, params = {}, query = {}, body = {} } = {}) {
  return { params, query, body, get(name) { return name === "origin" ? origin : undefined; } };
}

test("creates invitations from route workspace context and never accepts browser identity fields", async () => {
  let input;
  const handlers = createWorkspaceInvitationHandlers({
    appBaseUrl: base,
    service: {
      async invite(value) { input = value; return { id: "invite-id", role: "reader", expiresAt: new Date("2026-12-31T12:00:00Z") }; },
      async accept() {},
    },
  });
  const res = response();
  await handlers.create(request({
    params: { workspaceId },
    body: { email: "analyst@example.com", role: "reader" },
  }), res, (error) => { throw error; });
  assert.equal(input.workspaceId, workspaceId);
  assert.equal(input.email, "analyst@example.com");
  assert.equal(res.statusCode, 202);
  assert.equal(res.body.data.role, "reader");
  assert.equal(JSON.stringify(res.body).includes("token"), false);

  const overposted = response();
  await handlers.create(request({
    params: { workspaceId },
    body: { email: "analyst@example.com", role: "reader", userId: "forged" },
  }), overposted, () => {});
  assert.equal(overposted.statusCode, 400);
});

test("rejects cross-origin invitation creation", async () => {
  const handlers = createWorkspaceInvitationHandlers({
    appBaseUrl: base,
    service: { async invite() { throw new Error("must not run"); }, async accept() {} },
  });
  const res = response();
  await handlers.create(request({
    origin: "https://attacker.example",
    params: { workspaceId },
    body: { email: "analyst@example.com", role: "reader" },
  }), res, () => {});
  assert.equal(res.statusCode, 403);
});

test("renders a no-store, no-referrer confirmation page and escapes the bearer token", async () => {
  const handlers = createWorkspaceInvitationHandlers({
    appBaseUrl: base,
    service: { async invite() {}, async accept() {} },
  });
  const res = response();
  await handlers.acceptancePage(request({ query: { token } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["cache-control"], "no-store");
  assert.equal(res.headers["referrer-policy"], "no-referrer");
  assert.match(res.body, new RegExp('name="token" value="' + token + '"'));
  assert.match(res.body, /Sign in to the CASEFILE account whose verified email/);
});

test("accepts only a same-origin, token-only POST and redirects after verified service acceptance", async () => {
  let accepted;
  const handlers = createWorkspaceInvitationHandlers({
    appBaseUrl: base,
    service: {
      async invite() {},
      async accept(value) { accepted = value; return { workspaceId, role: "reviewer" }; },
    },
  });
  const denied = response();
  await handlers.accept(request({ origin: "https://attacker.example", body: { token } }), denied, () => {});
  assert.equal(denied.statusCode, 403);
  const overposted = response();
  await handlers.accept(request({ body: { token, role: "owner" } }), overposted, () => {});
  assert.equal(overposted.statusCode, 404);
  const success = response();
  await handlers.accept(request({ body: { token } }), success, (error) => { throw error; });
  assert.equal(accepted.token, token);
  assert.equal(success.redirectCode, 303);
  assert.equal(success.redirectUrl, "/account?notice=invitation-accepted&workspaceId=" + workspaceId);
});
