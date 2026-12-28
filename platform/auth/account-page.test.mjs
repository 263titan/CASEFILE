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

test("offers explicit providers but never exposes ChatGPT as an enabled Auth0 connection", () => {
  const html = renderAccountPage({
    catalogue: [
      { id: "github", enabled: true, label: "GitHub" },
      { id: "chatgpt", enabled: true, label: "ChatGPT" },
    ],
    user: { sub: "github|primary" },
    linkingEnabled: true,
  });
  assert.match(html, /Verify second identity/);
  assert.match(html, /ChatGPT/);
  assert.match(html, /NOT AVAILABLE/);
  assert.doesNotMatch(html, /value="chatgpt"/);
});

test("escapes provider and workspace labels before rendering account markup", () => {
  const html = renderAccountPage({
    catalogue: [{ id: "github", enabled: true, label: "<script>alert(1)</script>" }],
    user: { sub: "github|primary", name: "<img src=x onerror=alert(1)>" },
    workspaces: [{ name: "<svg onload=alert(1)>", kind: "individual", role: "owner" }],
  });
  assert.doesNotMatch(html, /<script>alert/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<svg onload/);
});
