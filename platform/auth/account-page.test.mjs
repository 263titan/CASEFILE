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

test("highlights and quick-launches only an authorized workspace matching workspaceId", () => {
  const authorizedId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const forgedId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const html = renderAccountPage({
    user: { sub: "github|primary", name: "Analyst", email_verified: true },
    notice: "workspace-created",
    highlightedWorkspaceId: authorizedId,
    workspaces: [{ id: authorizedId, name: "New Research Desk", kind: "individual", role: "owner" }],
  });
  assert.match(html, /EMAIL VERIFIED/);
  assert.match(html, /workspace-item-highlighted/);
  assert.match(html, /Open New Research Desk →/);

  const unverifiedForged = renderAccountPage({
    user: { sub: "github|primary", name: "Analyst", email_verified: false },
    notice: "workspace-created",
    highlightedWorkspaceId: forgedId,
    workspaces: [{ id: authorizedId, name: "New Research Desk", kind: "individual", role: "owner" }],
  });
  assert.match(unverifiedForged, /EMAIL UNVERIFIED/);
  assert.doesNotMatch(unverifiedForged, /workspace-quick-launch/);
  assert.doesNotMatch(unverifiedForged, new RegExp(forgedId));
});
