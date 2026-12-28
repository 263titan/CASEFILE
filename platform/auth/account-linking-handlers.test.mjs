import assert from "node:assert/strict";
import test from "node:test";
import { createAccountLinkingHandlers } from "./account-linking-handlers.mjs";

const base = "https://private.casefile.example";
const attemptId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function response() {
  return {
    statusCode: 200,
    headers: {},
    redirectCode: null,
    redirectUrl: null,
    body: null,
    set(name, value) { this.headers[name] = value; return this; },
    status(value) { this.statusCode = value; return this; },
    send(value) { this.body = value; return this; },
    json(value) { this.body = value; return this; },
    redirect(code, url) { this.redirectCode = code; this.redirectUrl = url; return this; },
  };
}

function request({ origin = base, body = {}, query = {}, params = {}, client = {} } = {}) {
  return {
    body,
    query,
    params,
    get(name) { return name === "origin" ? origin : undefined; },
    auth0: { client },
  };
}

test("starts a provider-specific second proof with fresh authentication and a fixed callback path", async () => {
  let loginOptions;
  let started;
  const handlers = createAccountLinkingHandlers({
    appBaseUrl: base,
    service: {
      async begin(value) {
        started = value;
        return { connection: "google-oauth2", returnTo: "/auth/link/secondary-complete?attemptId=" + attemptId };
      },
      async completeSecondary() {},
      async pendingForPrimary() {},
      async confirm() {},
    },
  });
  const res = response();
  await handlers.start(request({
    body: { provider: "google" },
    client: {
      async startInteractiveLogin(options) {
        loginOptions = options;
        return new URL("https://tenant.auth0.com/authorize");
      },
    },
  }), res, (error) => { throw error; });
  assert.equal(started.provider, "google");
  assert.equal(res.redirectCode, 303);
  assert.equal(loginOptions.authorizationParams.connection, "google-oauth2");
  assert.equal(loginOptions.authorizationParams.prompt, "login");
  assert.equal(loginOptions.authorizationParams.max_age, 0);
  assert.equal(loginOptions.authorizationParams.redirect_uri, base + "/auth/callback");
  assert.equal(loginOptions.appState.returnTo, "/auth/link/secondary-complete?attemptId=" + attemptId);
});

test("rejects cross-origin and over-posted link-start requests", async () => {
  const handlers = createAccountLinkingHandlers({
    appBaseUrl: base,
    service: {
      async begin() { throw new Error("must not be called"); },
      async completeSecondary() {},
      async pendingForPrimary() {},
      async confirm() {},
    },
  });
  const crossOrigin = response();
  await handlers.start(request({ origin: "https://attacker.example", body: { provider: "google" } }), crossOrigin, () => {});
  assert.equal(crossOrigin.statusCode, 403);
  const overPosted = response();
  await handlers.start(request({ body: { provider: "google", primarySubject: "forged" } }), overPosted, () => {});
  assert.equal(overPosted.statusCode, 400);
});

test("records secondary proof and immediately ends the secondary application session", async () => {
  let completed;
  let logoutOptions;
  const handlers = createAccountLinkingHandlers({
    appBaseUrl: base,
    service: {
      async begin() {},
      async completeSecondary(value) { completed = value; },
      async pendingForPrimary() {},
      async confirm() {},
    },
  });
  const res = response();
  await handlers.completeSecondary(request({
    query: { attemptId },
    client: {
      async logout(options) {
        logoutOptions = options;
        return new URL("https://tenant.auth0.com/v2/logout");
      },
    },
  }), res, (error) => { throw error; });
  assert.equal(completed.attemptId, attemptId);
  assert.equal(res.redirectCode, 303);
  assert.equal(
    logoutOptions.returnTo,
    base + "/account?notice=link-secondary-verified&linkAttemptId=" + attemptId,
  );
});

test("requires same-origin confirmation and redirects only after service success", async () => {
  let confirmed;
  const handlers = createAccountLinkingHandlers({
    appBaseUrl: base,
    service: {
      async begin() {},
      async completeSecondary() {},
      async pendingForPrimary() {},
      async confirm(value) { confirmed = value; },
    },
  });
  const denied = response();
  await handlers.confirm(request({ origin: "https://attacker.example", params: { attemptId } }), denied, () => {});
  assert.equal(denied.statusCode, 403);
  const success = response();
  await handlers.confirm(request({ params: { attemptId }, body: {} }), success, (error) => { throw error; });
  assert.equal(confirmed.attemptId, attemptId);
  assert.equal(success.redirectCode, 303);
  assert.equal(success.redirectUrl, "/account?notice=account-linked");
});
