import assert from "node:assert/strict";
import test from "node:test";
import {
  createIdentityProviderCatalogue,
  resolveIdentityMethod,
} from "./identity-providers.mjs";

const configured = {
  auth0Domain: "casefile.example.auth0.com",
  auth0ClientId: "public-client-id",
  enabledConnections: [
    "github",
    "google-oauth2",
    "facebook",
    "Username-Password-Authentication",
  ],
};

test("fails closed when Auth0 configuration is missing", () => {
  const catalogue = createIdentityProviderCatalogue();
  assert.ok(catalogue.every((provider) => provider.enabled === false));
  assert.equal(resolveIdentityMethod(catalogue, "github").ok, false);
  assert.equal(resolveIdentityMethod(catalogue, "email-password").ok, false);
});

test("enables only explicitly configured social and database connections", () => {
  const catalogue = createIdentityProviderCatalogue(configured);
  for (const id of ["github", "google", "facebook", "email-password", "username-password"]) {
    assert.equal(catalogue.find((provider) => provider.id === id).enabled, true);
  }
  assert.equal(catalogue.find((provider) => provider.id === "chatgpt").enabled, false);
});

test("username and email login use one database connection without exposing passwords", () => {
  const catalogue = createIdentityProviderCatalogue(configured);
  const email = resolveIdentityMethod(catalogue, "email-password");
  const username = resolveIdentityMethod(catalogue, "username-password");
  assert.deepEqual(email, {
    ok: true,
    provider: "auth0",
    connection: "Username-Password-Authentication",
  });
  assert.deepEqual(username, email);
  assert.equal(catalogue.find((provider) => provider.id === "username-password")
    .emailRequiredAtRegistration, true);
  assert.equal(JSON.stringify(catalogue).includes("public-client-id"), false);
});

test("ChatGPT remains disabled until OpenAI approves and provisions a client", () => {
  const pending = createIdentityProviderCatalogue({
    ...configured,
    openAIClientId: "oaiapp_example",
    openAIApprovalStatus: "pending",
    openAIRedirectUri: "https://workbench.casefile.example/auth/chatgpt/callback",
  });
  assert.equal(resolveIdentityMethod(pending, "chatgpt").ok, false);

  const withoutCallback = createIdentityProviderCatalogue({
    ...configured,
    openAIClientId: "oaiapp_example",
    openAIApprovalStatus: "approved",
  });
  assert.equal(resolveIdentityMethod(withoutCallback, "chatgpt").ok, false);

  const approved = createIdentityProviderCatalogue({
    ...configured,
    openAIClientId: "oaiapp_example",
    openAIApprovalStatus: "approved",
    openAIRedirectUri: "https://workbench.casefile.example/auth/chatgpt/callback",
  });
  assert.deepEqual(resolveIdentityMethod(approved, "chatgpt"), {
    ok: true,
    provider: "chatgpt-oidc",
  });
});

test("rejects arbitrary identity connections rather than accepting browser-selected URLs", () => {
  assert.throws(() => createIdentityProviderCatalogue({
    ...configured,
    enabledConnections: ["https://attacker.example"],
  }), TypeError);
  const catalogue = createIdentityProviderCatalogue(configured);
  assert.equal(resolveIdentityMethod(catalogue, "https://attacker.example").ok, false);
  assert.equal(resolveIdentityMethod(catalogue, "unknown").ok, false);
});

test("rejects malformed Auth0 domains and missing client identifiers", () => {
  for (const overrides of [
    { auth0Domain: "https://casefile.example.auth0.com" },
    { auth0Domain: "casefile.example.auth0.com/path" },
    { auth0ClientId: " " },
  ]) {
    const catalogue = createIdentityProviderCatalogue({ ...configured, ...overrides });
    assert.ok(catalogue.every((provider) => provider.enabled === false));
  }
});

test("provider catalogue is immutable and contains no secret-bearing fields", () => {
  const catalogue = createIdentityProviderCatalogue(configured);
  assert.ok(Object.isFrozen(catalogue));
  assert.ok(catalogue.every((provider) => Object.isFrozen(provider)));
  for (const provider of catalogue) {
    assert.equal("clientSecret" in provider, false);
    assert.equal("password" in provider, false);
    assert.equal("accessToken" in provider, false);
  }
});
