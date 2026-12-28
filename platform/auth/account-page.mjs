const labels = Object.freeze({
  github: "GitHub",
  google: "Google",
  facebook: "Facebook",
  "email-password": "Email or username",
  chatgpt: "ChatGPT",
});

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

export function renderAccountPage({ catalogue = [], mode = "login", notice = "", user = null, workspaces = [] } = {}) {
  const selectedMode = mode === "signup" ? "signup" : "login";
  const noticeText = notice === "signed-out"
    ? "You have been signed out."
    : notice === "authenticated"
      ? "Identity verified. Workspace access is still checked separately."
      : notice === "provider-unavailable"
        ? "That sign-in method is not configured yet."
        : notice === "workspace-created"
          ? "Your private workspace has been created."
        : "";
  const signedIn = user && typeof user.sub === "string";
  const userLabel = signedIn ? (typeof user.name === "string" && user.name.trim() ? user.name : typeof user.email === "string" ? user.email : "Verified CASEFILE account") : "";
  const workspaceItems = workspaces.map((workspace) => `<li><span><strong>${escapeHtml(workspace.name)}</strong><small>${escapeHtml(workspace.kind)} workspace</small></span><em>${escapeHtml(workspace.role)}</em></li>`).join("");
  const workspacePanel = workspaces.length
    ? `<section class="workspace-panel"><h2>Your workspaces</h2><ul>${workspaceItems}</ul></section>`
    : `<section class="workspace-panel"><h2>No workspace memberships yet</h2><p>Create your own private workspace, or accept an invitation from an authorized workspace owner. Signing in alone does not add you to another person's investigations.</p><form method="post" action="/api/workspaces"><label for="workspace-name">Private workspace name</label><input id="workspace-name" name="name" maxlength="120" required autocomplete="off"><button type="submit">Create private workspace</button></form></section>`;
  const methods = catalogue.filter((method) => method.id !== "username-password");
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
    const href = `/auth/start/${encodeURIComponent(method.id)}?mode=${selectedMode}`;
    return `<a class="method" href="${href}"><span class="method-label">${escapeHtml(label)}</span><span class="method-arrow" aria-hidden="true">↗</span>${note ? `<small>${escapeHtml(note)}</small>` : ""}</a>`;
  }).join("");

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
        <a href="/account?mode=login" ${selectedMode === "login" ? 'aria-current="page"' : ""}>Sign in</a>
        <a href="/account?mode=signup" ${selectedMode === "signup" ? 'aria-current="page"' : ""}>Create account</a>
      </nav>
      ${noticeText ? `<p class="notice" role="status">${escapeHtml(noticeText)}</p>` : ""}
      ${signedIn ? `<div class="signed-in"><span class="signed-in-dot"></span><div><strong>Signed in</strong><small>${escapeHtml(userLabel)}</small></div><form method="post" action="/auth/logout"><button type="submit">Sign out</button></form></div>${workspacePanel}` : `<div class="method-list">${buttons}</div><p class="recovery">Forgot your password? Use the recovery link on the secure hosted sign-in page.</p>`}
      <div class="security-note"><span aria-hidden="true">◈</span><p><strong>Identity is not workspace permission.</strong> Signing in never grants access to an existing investigation. Workspace membership and roles are checked independently on every private request.</p></div>
    </section>
    <footer>CASEFILE · RESEARCH WITH PROVENANCE · <a href="https://virtuewise.github.io/CASEFILE/">PUBLIC ARCHIVE</a></footer>
  </main>
</body>
</html>`;
}
