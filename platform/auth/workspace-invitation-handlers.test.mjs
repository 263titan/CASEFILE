import assert from "node:assert/strict";
import test from "node:test";
import { createWorkspaceInvitationHandlers } from "./workspace-invitation-handlers.mjs";

const base = "https://private.casefile.example";
const token = "a".repeat(43);
const cookieToken = "b".repeat(43);
const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const invitationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function response() {
  return {
    statusCode: 200,
    headers: {},
    cookies: [],
    redirectCode: null,
    redirectUrl: null,
    body: null,
    set(name, value) { this.headers[name] = value; return this; },
    append(name, value) { this.cookies.push([name, value]); return this; },
    status(value) { this.statusCode = value; return this; },
    send(value) { this.body = value; return this; },
    json(value) { this.body = value; return this; },
    redirect(code, url) { this.redirectCode = code; this.redirectUrl = url; return this; },
  };
}

function request({ origin = base, cookie = "", body = {}, query = {}, params = {}, session = null } = {}) {
  return {
    body,
    query,
    params,
    headers: { cookie },
    get(name) {
      if (name === "origin") return origin;
      if (name === "cookie") return cookie;
      return undefined;
    },
    auth0: { client: { getSession: async () => session } },
  };
}

function handlers(overrides = {}) {
  const service = {
    async create() {
      return {
        id: invitationId,
        workspaceId,
        workspaceName: "Private research",
        email: "invitee@example.org",
        role: "reader",
        expiresAt: new Date("2027-01-04T12:00:00.000Z"),
        inviteUrl: base + "/invitations/accept?token=" + token,
      };
    },
    async exchangeToken() { return cookieToken; },
    async preview() {
      return {
        workspaceName: "Private research",
        role: "reader",
        expiresAt: new Date("2027-01-04T12:00:00.000Z"),
        invitedEmail: "invitee@example.org",
        emailVerified: true,
        emailMatches: true,
      };
    },
    async accept() { return { workspaceId }; },
    async revoke() { return { revoked: true }; },
    ...overrides,
  };
  return createWorkspaceInvitationHandlers({ service, appBaseUrl: base });
}

test("creates a one-time invitation page only for same-origin strict form submissions", async () => {
  const handler = handlers();
  const res = response();
  await handler.create(request({ params: { workspaceId }, body: { email: "invitee@example.org", role: "reader" } }), res, (error) => { throw error; });
  assert.equal(res.statusCode, 201);
  assert.match(res.body, /Invitation created/);
  assert.match(res.body, new RegExp(token));
  assert.match(res.headers["Cache-Control"], /no-store/);
  const denied = response();
  await handler.create(request({ origin: "https://attacker.example", params: { workspaceId }, body: { email: "x@example.org", role: "reader" } }), denied, () => {});
  assert.equal(denied.statusCode, 403);
  const overPosted = response();
  await handler.create(request({ params: { workspaceId }, body: { email: "x@example.org", role: "owner" , userId: "forged" } }), overPosted, () => {});
  assert.equal(overPosted.statusCode, 400);
});

test("exchanges the bearer token for an HttpOnly cookie and removes it from the address bar", async () => {
  let exchanged;
  const handler = handlers({ async exchangeToken(value) { exchanged = value; return cookieToken; } });
  const res = response();
  await handler.acceptPage(request({ query: { token } }), res, (error) => { throw error; });
  assert.equal(exchanged.token, token);
  assert.equal(res.redirectCode, 303);
  assert.equal(res.redirectUrl, "/invitations/accept");
  assert.match(res.cookies[0][1], /HttpOnly; Secure; SameSite=Lax/);
  assert.match(res.headers["Referrer-Policy"], /no-referrer/);
});

test("preserves the temporary invitation cookie while redirecting unauthenticated users to sign-in", async () => {
  const handler = handlers();
  const res = response();
  await handler.acceptPage(request({ cookie: "casefile_invite=" + cookieToken }), res, (error) => { throw error; });
  assert.equal(res.redirectCode, 303);
  assert.equal(res.redirectUrl, "/account?notice=invitation-pending&returnTo=%2Finvitations%2Faccept");
});

test("renders an explicit acceptance screen only for a matching verified email", async () => {
  const handler = handlers();
  const res = response();
  await handler.acceptPage(request({
    cookie: "casefile_invite=" + cookieToken,
    session: { user: { sub: "auth0|invitee" } },
  }), res, (error) => { throw error; });
  assert.match(res.body, /Accept workspace invitation/);
  assert.match(res.body, /Accept invitation/);
  const mismatchHandler = handlers({
    async preview() {
      return {
        workspaceName: "Private research",
        role: "reader",
        expiresAt: new Date(),
        invitedEmail: "invitee@example.org",
        emailVerified: true,
        emailMatches: false,
      };
    },
  });
  const mismatch = response();
  await mismatchHandler.acceptPage(request({
    cookie: "casefile_invite=" + cookieToken,
    session: { user: { sub: "auth0|other" } },
  }), mismatch, (error) => { throw error; });
  assert.match(mismatch.body, /another account/);
  assert.doesNotMatch(mismatch.body, /Accept invitation/);
});

test("acceptance requires same-origin POST and clears the temporary cookie", async () => {
  let accepted;
  const handler = handlers({ async accept(value) { accepted = value; return { workspaceId }; } });
  const res = response();
  await handler.accept(request({ cookie: "casefile_invite=" + cookieToken, body: {} }), res, (error) => { throw error; });
  assert.equal(accepted.cookieToken, cookieToken);
  assert.equal(res.redirectCode, 303);
  assert.match(res.redirectUrl, /invitation-accepted/);
  assert.match(res.cookies[0][1], /Max-Age=0/);
  const denied = response();
  await handler.accept(request({ origin: "https://attacker.example", cookie: "casefile_invite=" + cookieToken }), denied, () => {});
  assert.equal(denied.statusCode, 403);
});

test("revokes invitations only through same-origin requests", async () => {
  let revoked;
  const handler = handlers({ async revoke(value) { revoked = value; return { revoked: true }; } });
  const res = response();
  await handler.revoke(request({ params: { workspaceId, invitationId }, body: {} }), res, (error) => { throw error; });
  assert.equal(revoked.workspaceId, workspaceId);
  assert.equal(revoked.invitationId, invitationId);
  assert.equal(res.redirectCode, 303);
  const denied = response();
  await handler.revoke(request({ origin: "https://attacker.example", params: { workspaceId, invitationId } }), denied, () => {});
  assert.equal(denied.statusCode, 403);
});

test("invitation cookie omits Secure flag only on HTTP localhost development origins", async () => {
  const localBase = "http://localhost:3000";
  const localHandler = createWorkspaceInvitationHandlers({
    appBaseUrl: localBase,
    service: {
      async create() {},
      async exchangeToken() { return cookieToken; },
      async preview() {},
      async accept() { return { workspaceId }; },
      async revoke() {},
    },
  });
  const res = response();
  await localHandler.acceptPage(request({ origin: localBase, query: { token } }), res, (error) => { throw error; });
  assert.equal(res.redirectCode, 303);
  assert.match(res.cookies[0][1], /HttpOnly; SameSite=Lax/);
  assert.doesNotMatch(res.cookies[0][1], /; Secure/);
});
