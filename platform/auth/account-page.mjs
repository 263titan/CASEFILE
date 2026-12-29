const labels = Object.freeze({
  github: "GitHub",
  google: "Google",
  facebook: "Facebook",
  "email-password": "Email or username",
  chatgpt: "ChatGPT",
});
const providerLabels = Object.freeze({
  github: "GitHub",
  "google-oauth2": "Google",
  facebook: "Facebook",
  auth0: "Email/password",
});
const primaryProviderMethods = Object.freeze({
  github: "github",
  "google-oauth2": "google",
  facebook: "facebook",
  auth0: "email-password",
});
const LINK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

export function renderAccountPage({
  catalogue = [],
  mode = "login",
  notice = "",
  user = null,
  workspaces = [],
  linkAttemptId = "",
  returnTo = "",
  pendingLink = null,
  highlightedWorkspaceId = "",
  linkingEnabled = false,
} = {}) {
  const validLinkAttemptId = typeof linkAttemptId === "string" && LINK_ID.test(linkAttemptId)
    ? linkAttemptId
    : "";
  const selectedMode = validLinkAttemptId ? "login" : mode === "signup" ? "signup" : "login";
  const linkQuery = validLinkAttemptId ? "&amp;linkAttemptId=" + encodeURIComponent(validLinkAttemptId) : "";
  const safeReturnTo = ["/", "/invitations/accept"].includes(returnTo) && !validLinkAttemptId ? returnTo : "";
  const returnQuery = safeReturnTo ? "&amp;returnTo=" + encodeURIComponent(safeReturnTo) : "";
  const noticeMessages = {
    "signed-out": "You have been signed out.",
    authenticated: "Identity verified. Workspace access is still checked separately.",
    "provider-unavailable": "That sign-in method is not configured yet.",
    "workspace-created": "Your private workspace has been created.",
    "link-secondary-verified": "The second identity was verified. Sign in again with your original account to confirm the link.",
    "account-linked": "The sign-in method is now explicitly linked to this CASEFILE account.",
    "invitation-pending": "A workspace invitation is waiting. Sign in with the invited verified email address to accept it.",
    "invitation-accepted": "Workspace invitation accepted. Your membership is now active.",
    "invitation-revoked": "Workspace invitation revoked.",
    "workspace-required": "Create a private workspace or accept an invitation before opening the workbench.",
    "choose-workspace": "Choose one of your authorized workspaces below to continue.",
  };
  const noticeText = noticeMessages[notice] ?? "";
  const signedIn = user && typeof user.sub === "string";
  const emailVerified = signedIn && user.email_verified === true;
  const highlightedWorkspace = signedIn && typeof highlightedWorkspaceId === "string" && LINK_ID.test(highlightedWorkspaceId)
    ? workspaces.find((workspace) => workspace.id === highlightedWorkspaceId) ?? null
    : null;
  const userLabel = signedIn
    ? (typeof user.name === "string" && user.name.trim()
      ? user.name
      : typeof user.email === "string"
        ? user.email
        : "Verified CASEFILE account")
    : "";
  const workspaceItems = workspaces.map((workspace) => {
    const role = String(workspace.role);
    const canInvite = role === "owner" || role === "administrator";
    const inviteRoles = role === "owner"
      ? ["administrator", "investigator", "editor", "reviewer", "reader"]
      : ["investigator", "editor", "reviewer", "reader"];
    const inviteOptions = inviteRoles.map((inviteRole) => (
      "<option value=\"" + inviteRole + "\">" + inviteRole + "</option>"
    )).join("");
    const inviteForm = canInvite
      ? "<form class=\"workspace-invite-form\" method=\"post\" action=\"/api/workspaces/" + encodeURIComponent(workspace.id) + "/invitations\">"
        + "<label for=\"invite-email-" + escapeHtml(workspace.id) + "\">Invite a verified email address</label>"
        + "<input id=\"invite-email-" + escapeHtml(workspace.id) + "\" name=\"email\" type=\"email\" maxlength=\"254\" required autocomplete=\"off\">"
        + "<label for=\"invite-role-" + escapeHtml(workspace.id) + "\">Workspace role</label>"
        + "<select id=\"invite-role-" + escapeHtml(workspace.id) + "\" name=\"role\" required>" + inviteOptions + "</select>"
        + "<button type=\"submit\">Create invitation link</button>"
        + "<small>Access begins only after the recipient verifies the invited email and accepts.</small></form>"
      : "";
    const pendingInvitations = Array.isArray(workspace.invitations) ? workspace.invitations : [];
    const invitationItems = pendingInvitations.map((invitation) => (
      "<li><span><strong>" + escapeHtml(invitation.email) + "</strong><small>" + escapeHtml(invitation.role)
      + " · expires " + escapeHtml(new Date(invitation.expiresAt).toISOString()) + "</small></span>"
      + "<form method=\"post\" action=\"/api/workspaces/" + encodeURIComponent(workspace.id)
      + "/invitations/" + encodeURIComponent(invitation.id) + "/revoke\"><button type=\"submit\">Revoke</button></form></li>"
    )).join("");
    const invitationList = canInvite
      ? "<div class=\"pending-invitations\"><h3>Pending invitations</h3>"
        + (pendingInvitations.length ? "<ul>" + invitationItems + "</ul>" : "<p>No pending invitations.</p>")
        + "</div>"
      : "";
    const isHighlighted = highlightedWorkspace !== null && workspace.id === highlightedWorkspace.id;
    return "<li" + (isHighlighted ? ' class="workspace-item-highlighted"' : "") + "><span><strong>" + escapeHtml(workspace.name) + "</strong><small>"
      + escapeHtml(workspace.kind) + " workspace</small></span><em>" + escapeHtml(role)
      + "</em><a class=\"workspace-open-link\" href=\"/?workspaceId=" + encodeURIComponent(workspace.id) + "\">Open workspace</a>"
      + inviteForm + invitationList + "</li>";
  }).join("");
  const workspacePanel = `<section class="workspace-panel" id="workspaces"><h2>Your workspaces</h2>${workspaces.length
    ? `<ul>${workspaceItems}</ul>`
    : `<p>You have no active workspace memberships yet. Create a private workspace or accept an invitation from an authorized owner.</p>`}
    <form method="post" action="/api/workspaces">
      <label for="workspace-name">Private workspace name</label>
      <input id="workspace-name" name="name" maxlength="120" required autocomplete="off">
      <button type="submit">Create private workspace</button>
    </form>
  </section>`;
  const methods = catalogue.filter((method) => method.id !== "username-password");
  const linkableMethods = catalogue.filter((method) => (
    method.enabled === true && ["github", "google", "facebook", "email-password"].includes(method.id)
  ));
  const linkProviderOptions = linkableMethods.map((method) => (
    `<option value="${escapeHtml(method.id)}">${escapeHtml(labels[method.id] ?? method.label)}</option>`
  )).join("");
  const buttons = methods.map((method) => {
    const label = labels[method.id] ?? method.label;
    const enabled = method.enabled === true && method.id !== "chatgpt";
    const note = method.id === "chatgpt"
      ? "Available only after OpenAI approval and CASEFILE's separate OIDC integration."
      : method.id === "email-password"
        ? "Email is required when creating an account. Existing users may sign in with username or email."
        : "";
    if (!enabled) {
      return `<div class="method method-disabled" aria-disabled="true"><span>${escapeHtml(label)}</span><small>${escapeHtml(note || "Not configured")}</small><span class="method-status">NOT AVAILABLE</span></div>`;
    }
    const href = `/auth/start/${encodeURIComponent(method.id)}?mode=${selectedMode}${linkQuery}${returnQuery}`;
    return `<a class="method" href="${href}"><span class="method-label">${escapeHtml(label)}</span><span class="method-arrow" aria-hidden="true">↗</span>${note ? `<small>${escapeHtml(note)}</small>` : ""}</a>`;
  }).join("");

  let linkingPanel = "";
  if (signedIn && linkingEnabled && pendingLink) {
    const providerName = providerLabels[pendingLink.provider] ?? "the second identity provider";
    const primaryMethod = primaryProviderMethods[pendingLink.primaryProvider];
    const reauthenticate = primaryMethod
      ? `<a class="method" href="/auth/start/${primaryMethod}?mode=login&amp;linkAttemptId=${encodeURIComponent(pendingLink.id)}">Re-authenticate primary account</a>`
      : "";
    linkingPanel = `<section class="link-panel" id="link-methods"><h2>Confirm identity link</h2>
      <p>${escapeHtml(providerName)} has been verified as a second sign-in method. Re-authenticate your original account, then explicitly confirm the link. Matching email addresses never link accounts automatically.</p>
      ${reauthenticate}
      <form method="post" action="/api/account/links/${encodeURIComponent(pendingLink.id)}/confirm">
        <button type="submit">Confirm linking to this account</button>
      </form>
    </section>`;
  } else if (signedIn && linkingEnabled) {
    linkingPanel = `<section class="link-panel" id="link-methods"><h2>Additional sign-in methods</h2>
      <p>Linking requires a fresh sign-in to both identities. Matching email addresses never link accounts automatically. Accounts with existing workspace access must be reviewed separately.</p>
      ${linkProviderOptions ? `<form method="post" action="/api/account/links">
        <label for="link-provider">Sign-in method to link</label>
        <select id="link-provider" name="provider" required>
          <option value="">Choose a provider</option>
          ${linkProviderOptions}
        </select>
        <button type="submit">Verify second identity</button>
      </form>` : `<p>No additional sign-in methods are configured for linking.</p>`}
    </section>`;
  }
  const pendingLinkNote = !signedIn && !noticeText && validLinkAttemptId
    ? '<p class="notice" role="status">The second identity was verified. Sign in with your original CASEFILE account to finish linking.</p>'
    : "";

  const noticeLaunch = highlightedWorkspace && (notice === "workspace-created" || notice === "invitation-accepted")
    ? `<p class="workspace-quick-launch"><a class="workspace-open-link" href="/?workspaceId=${encodeURIComponent(highlightedWorkspace.id)}">Open ${escapeHtml(highlightedWorkspace.name)} →</a></p>`
    : "";
  const verifiedBadge = signedIn
    ? `<span class="verification-pill ${emailVerified ? "is-verified" : "is-unverified"}">${emailVerified ? "EMAIL VERIFIED" : "EMAIL UNVERIFIED"}</span>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <meta name="referrer" content="no-referrer">
  <meta name="theme-color" content="#0b0d10">
  <title>${selectedMode === "signup" ? "Create your account" : "Sign in"} — CASEFILE</title>
  <link rel="stylesheet" href="/account.css">
</head>
<body>
  <main class="auth-shell">
    <a class="brand" href="/account" aria-label="CASEFILE account home"><span class="brand-mark">C<span>F</span></span><span><strong>CASEFILE</strong><small>OBSIDIAN RECORD</small></span></a>
    <section class="auth-card" aria-labelledby="auth-title">
      <p class="eyebrow">PRIVATE RESEARCH WORKSPACE</p>
      <h1 id="auth-title">${selectedMode === "signup" ? "Create your account" : "Welcome back"}<span>.</span></h1>
      <p class="intro">${selectedMode === "signup" ? "Establish your CASEFILE identity. Workspace access is granted separately." : "Sign in to continue to your private research environment."}</p>
      <nav class="mode-tabs" aria-label="Account access">
        <a href="/account?mode=login${returnQuery}" ${selectedMode === "login" ? 'aria-current="page"' : ""}>Sign in</a>
        ${validLinkAttemptId ? "" : `<a href="/account?mode=signup${returnQuery}" ${selectedMode === "signup" ? 'aria-current="page"' : ""}>Create account</a>`}
      </nav>
      ${noticeText ? `<p class="notice" role="status">${escapeHtml(noticeText)}</p>` : ""}
      ${noticeLaunch}
      ${pendingLinkNote}
      ${signedIn
        ? `<div class="signed-in"><span class="signed-in-dot"></span><div><strong>Signed in</strong><small>${escapeHtml(userLabel)}</small>${verifiedBadge}</div><form method="post" action="/auth/logout"><button type="submit">Sign out</button></form></div>${workspacePanel}${safeReturnTo === "/invitations/accept" ? `<p><a href="/invitations/accept">Continue to your workspace invitation</a></p>` : ""}${linkingPanel}`
        : `<div class="method-list">${buttons}</div><p class="recovery">Forgot your password? Use the recovery link on the secure hosted sign-in page.</p>`}
      <div class="security-note"><span aria-hidden="true">◈</span><p><strong>Identity is not workspace permission.</strong> Signing in never grants access to an existing investigation. Workspace membership and roles are checked independently on every private request.</p></div>
    </section>
    <footer>CASEFILE · RESEARCH WITH PROVENANCE · <a href="https://virtuewise.github.io/CASEFILE/">PUBLIC ARCHIVE</a></footer>
  </main>
</body>
</html>`;
}
