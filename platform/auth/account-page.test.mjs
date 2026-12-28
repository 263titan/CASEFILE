import assert from "node:assert/strict";
import test from "node:test";
import { renderAccountPage } from "./account-page.mjs";

const attemptId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

test("renders explicit identity-link confirmation only for a pending primary account", () => {
  const html = renderAccountPage({
    catalogue: [{ id: "github", enabled: true, label: "GitHub" }],
    user: { sub: "github|primary", name: "Analyst" },
    linkingEnabled: true,
    linkAttemptId: attemptId,
    pendingLink: { id: attemptId, provider: "google-oauth2", primaryProvider: "github" },
  });
  assert.match(html, /Confirm identity link/);
  assert.match(html, /Re-authenticate primary account/);
  assert.match(html, new RegExp("/api/account/links/" + attemptId + "/confirm"));
  assert.match(html, /Matching email addresses never link accounts automatically/);
});

test("preserves a pending link attempt across the primary sign-in redirect", () => {
  const html = renderAccountPage({
    catalogue: [{ id: "github", enabled: true, label: "GitHub" }],
    linkAttemptId: attemptId,
  });
  assert.match(html, new RegExp("/auth/start/github\\?mode=login&amp;linkAttemptId=" + attemptId));
  assert.match(html, /Sign in with your original CASEFILE account/);
  assert.doesNotMatch(html, /Create account/);
});

test("offers only configured link providers and keeps ChatGPT disabled", () => {
  const catalogue = [
    { id: "github", enabled: true, label: "GitHub" },
    { id: "chatgpt", enabled: true, label: "ChatGPT" },
  ];
  const signedIn = renderAccountPage({
    catalogue,
    user: { sub: "github|primary" },
    linkingEnabled: true,
  });
  assert.match(signedIn, /Verify second identity/);
  assert.doesNotMatch(signedIn, /value="chatgpt"/);
  const signedOut = renderAccountPage({ catalogue });
  assert.match(signedOut, /ChatGPT/);
  assert.match(signedOut, /NOT AVAILABLE/);
  assert.doesNotMatch(signedOut, /href="\/auth\/start\/chatgpt/);
});


test("preserves a safe workbench return path and links only listed memberships", () => {
  const signedOut = renderAccountPage({ catalogue: [{ id: "github", enabled: true, label: "GitHub" }], returnTo: "/" });
  assert.match(signedOut, /returnTo=%2F/);
  const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const signedIn = renderAccountPage({
    user: { sub: "github|primary", name: "Analyst" },
    workspaces: [{ id: workspaceId, name: "Private Research", kind: "individual", role: "owner" }],
  });
  assert.match(signedIn, new RegExp("/\\?workspaceId=" + workspaceId));
  assert.match(signedIn, /Open workspace/);
});
