import assert from "node:assert/strict";
import test from "node:test";
import { createAuthHandlers } from "./auth-handlers.mjs";
import { createIdentityProviderCatalogue } from "../security/identity-providers.mjs";

const base = "https://workbench.casefile.example";
const catalogue = createIdentityProviderCatalogue({
  auth0Domain: "casefile.example.auth0.com",
  auth0ClientId: "client-id",
  enabledConnections: ["github", "google-oauth2", "facebook", "Username-Password-Authentication"],
});

function response() {
  return {
    headers: {},
    statusCode: 200,
    redirected: null,
    body: null,
    set(headers) { this.headers = { ...this.headers, ...headers }; return this; },
    status(code) { this.statusCode = code; return this; },
    send(body) { this.body = body; return this; },
    json(body) { this.body = body; return this; },
    redirect(code, url) { this.statusCode = code; this.redirected = url; return this; },
  };
}

test("account screen renders enabled methods and keeps unapproved ChatGPT disabled", async () => {
  const handlers = createAuthHandlers({ catalogue, appBaseUrl: base });
  const res = response();
  await handlers.account({ query: { mode: "signup" }, auth0: { client: { getSession: async () => null } } }, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /Create your account/);
  assert.match(res.body, /Email or username/);
  assert.match(res.body, /GitHub/);
  assert.match(res.body, /ChatGPT/);
  assert.match(res.body, /aria-disabled="true"/);
  assert.match(res.headers["cache-control"], /no-store/);
  assert.match(res.headers["content-security-policy"], /frame-ancestors 'none'/);
});

test("provider login uses only a server allowlisted connection and hosted signup", async () => {
  const handlers = createAuthHandlers({ catalogue, appBaseUrl: base });
  let options;
  const res = response();
  await handlers.startLogin({
    params: { method: "github" },
    query: { mode: "signup", returnTo: "https://attacker.example" },
    auth0: { client: { startInteractiveLogin: async (value) => {
      options = value;
      return new URL("https://casefile.example.auth0.com/authorize?state=opaque");
    } } },
  }, res, (error) => { throw error; });
  assert.equal(options.authorizationParams.connection, "github");
  assert.equal(options.authorizationParams.screen_hint, "signup");
  assert.equal(options.authorizationParams.redirect_uri, base + "/auth/callback");
  assert.deepEqual(options.appState, { returnTo: "/account" });
  assert.equal(res.statusCode, 303);
});

test("forces fresh primary authentication and preserves the pending link after callback", async () => {
  const handlers = createAuthHandlers({ catalogue, appBaseUrl: base });
  const linkAttemptId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  let options;
  const res = response();
  await handlers.startLogin({
    params: { method: "github" },
    query: { mode: "login", linkAttemptId },
    auth0: { client: { startInteractiveLogin: async (value) => {
      options = value;
      return new URL("https://casefile.example.auth0.com/authorize?state=opaque");
    } } },
  }, res, (error) => { throw error; });
  assert.equal(options.authorizationParams.prompt, "login");
  assert.equal(options.authorizationParams.max_age, 0);
  assert.deepEqual(options.appState, { returnTo: "/account?linkAttemptId=" + linkAttemptId });
});

test("allows only the fixed invitation acceptance path as a post-login return target", async () => {
  const handlers = createAuthHandlers({ catalogue, appBaseUrl: base });
  let options;
  const res = response();
  await handlers.startLogin({
    params: { method: "github" },
    query: { mode: "login", returnTo: "/invitations/accept" },
    auth0: { client: { startInteractiveLogin: async (value) => {
      options = value;
      return new URL("https://casefile.example.auth0.com/authorize?state=opaque");
    } } },
  }, res, (error) => { throw error; });
  assert.deepEqual(options.appState, { returnTo: "/invitations/accept" });

  const unsafe = response();
  await handlers.startLogin({
    params: { method: "github" },
    query: { mode: "login", returnTo: "https://attacker.example" },
    auth0: { client: { startInteractiveLogin: async (value) => {
      options = value;
      return new URL("https://casefile.example.auth0.com/authorize?state=opaque");
    } } },
  }, unsafe, (error) => { throw error; });
  assert.deepEqual(options.appState, { returnTo: "/account" });
});

test("rejects unknown and disabled provider methods before calling Auth0", async () => {
  const handlers = createAuthHandlers({ catalogue, appBaseUrl: base });
  const res = response();
  let called = false;
  await handlers.startLogin({
    params: { method: "https://attacker.example" }, query: {},
    auth0: { client: { startInteractiveLogin: async () => { called = true; } } },
  }, res, (error) => { throw error; });
  assert.equal(called, false);
  assert.equal(res.redirected, "/account?notice=provider-unavailable");
});

test("ChatGPT is not sent to the Auth0 social-connection endpoint", async () => {
  const handlers = createAuthHandlers({ catalogue, appBaseUrl: base });
  const res = response();
  let called = false;
  await handlers.startLogin({
    params: { method: "chatgpt" }, query: {},
    auth0: { client: { startInteractiveLogin: async () => { called = true; } } },
  }, res, (error) => { throw error; });
  assert.equal(called, false);
  assert.equal(res.redirected, "/account?notice=provider-unavailable");
});

test("logout requires exact same-origin POST and delegates revocation to Auth0", async () => {
  const handlers = createAuthHandlers({ catalogue, appBaseUrl: base });
  const denied = response();
  await handlers.logout({ get: () => "https://attacker.example", auth0: { client: { logout: async () => { throw new Error("must not run"); } } } }, denied, (error) => { throw error; });
  assert.equal(denied.statusCode, 403);

  const allowed = response();
  let options;
  await handlers.logout({
    get: () => base,
    auth0: { client: { logout: async (value) => { options = value; return new URL("https://casefile.example.auth0.com/v2/logout"); } } },
  }, allowed, (error) => { throw error; });
  assert.equal(options.returnTo, base + "/account?notice=signed-out");
  assert.equal(allowed.statusCode, 303);
});

test("session endpoint returns profile claims only, never OAuth tokens", async () => {
  const handlers = createAuthHandlers({ catalogue, appBaseUrl: base });
  const res = response();
  await handlers.session({
    auth0: { client: { getSession: async () => ({
      user: { sub: "github|123", name: "Analyst", email: "a@example.org", email_verified: true },
      tokenSet: { accessToken: "must-not-leak" },
    }) } },
  }, res, (error) => { throw error; });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.authenticated, true);
  assert.equal(JSON.stringify(res.body).includes("must-not-leak"), false);
});

test("account screen preserves workspace-required and choose-workspace notices", async () => {
  const handlers = createAuthHandlers({ catalogue, appBaseUrl: base });
  const requiredRes = response();
  await handlers.account({
    query: { notice: "workspace-required" },
    auth0: { client: { getSession: async () => null } },
  }, requiredRes, (error) => { throw error; });
  assert.match(requiredRes.body, /Create a private workspace or accept an invitation before opening the workbench/);

  const chooseRes = response();
  await handlers.account({
    query: { notice: "choose-workspace" },
    auth0: { client: { getSession: async () => null } },
  }, chooseRes, (error) => { throw error; });
  assert.match(chooseRes.body, /Choose one of your authorized workspaces below to continue/);

  const unknownRes = response();
  await handlers.account({
    query: { notice: "<script>alert(1)</script>" },
    auth0: { client: { getSession: async () => null } },
  }, unknownRes, (error) => { throw error; });
  assert.equal(unknownRes.body.toLowerCase().includes("<script"), false);
  assert.equal(unknownRes.body.includes("alert(1)"), false);
});
