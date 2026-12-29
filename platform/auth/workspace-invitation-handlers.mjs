const COOKIE_NAME = "casefile_invite";
const COOKIE_MAX_AGE = 600;

const STATUS = Object.freeze({
  INVALID_WORKSPACE: 400,
  INVALID_INVITATION_EMAIL: 400,
  INVALID_INVITATION_ROLE: 400,
  INVALID_INVITATION_ID: 400,
  INVALID_INVITATION_TOKEN: 410,
  VERIFIED_EMAIL_REQUIRED: 403,
  WORKSPACE_INVITATION_FORBIDDEN: 403,
  INVITATION_ALREADY_PENDING: 409,
  INVITATION_NOT_PENDING: 409,
  INVITATION_ACCEPTANCE_FAILED: 409,
  INVITATION_ACCEPTANCE_FORBIDDEN: 403,
  ALREADY_WORKSPACE_MEMBER: 409,
});

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function readCookie(req, name) {
  const header = req.get?.("cookie") ?? req.headers?.cookie ?? "";
  for (const part of String(header).split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }
  return "";
}

function appendCookie(res, value) {
  res.append("Set-Cookie", value);
}

function setInvitationCookie(res, token, secure) {
  appendCookie(
    res,
    COOKIE_NAME + "=" + token + "; Max-Age=" + COOKIE_MAX_AGE
      + "; Path=/; HttpOnly" + (secure ? "; Secure" : "") + "; SameSite=Lax",
  );
}

function clearInvitationCookie(res, secure) {
  appendCookie(
    res,
    COOKIE_NAME + "=; Max-Age=0; Path=/; HttpOnly" + (secure ? "; Secure" : "") + "; SameSite=Lax",
  );
}

function sameOrigin(req, base) {
  return typeof req.get("origin") === "string" && req.get("origin") === base.origin;
}

function safeHtml(res, html, status = 200) {
  return res
    .status(status)
    .set("Content-Type", "text/html; charset=utf-8")
    .set("Cache-Control", "private, no-store")
    .set("Referrer-Policy", "no-referrer")
    .set("X-Content-Type-Options", "nosniff")
    .set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
    .send(html);
}

function safeError(res, error) {
  const status = STATUS[error?.code] ?? 503;
  return res.set("Cache-Control", "no-store").status(status).json({
    error: STATUS[error?.code] ? error.code.toLowerCase() : "workspace_invitation_unavailable",
  });
}

function maskEmail(email) {
  const [local, domain] = String(email).split("@");
  return (local.slice(0, 1) || "*") + "***@" + domain;
}

function pageShell(title, content) {
  return `<!doctype html><html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">
    <title>${escapeHtml(title)} — CASEFILE</title>
    <style>
      body{margin:0;background:#0b0d10;color:#eef2f6;font:16px/1.6 system-ui,sans-serif}
      main{max-width:680px;margin:8vh auto;padding:2rem}
      section{padding:2rem;border:1px solid #30343b;border-radius:1rem;background:#11151b}
      h1{margin-top:0;font-size:1.8rem}p{color:#b5bec9}
      a{color:#a9c7ff}label{display:block;margin:.8rem 0 .3rem}
      input{box-sizing:border-box;width:100%;padding:.85rem;border:1px solid #3b4654;border-radius:.5rem;background:#0b0d10;color:#fff}
      button{margin-top:1rem;padding:.8rem 1.1rem;border:1px solid #64748b;border-radius:.5rem;background:#202833;color:#fff;font:inherit;cursor:pointer}
      .meta{color:#aeb7c2;font-size:.9rem}
    </style></head><body><main><p class="meta">CASEFILE · OBSIDIAN RECORD</p><section>${content}</section></main></body></html>`;
}

function renderCreatedPage(invitation) {
  const content = `<h1>Invitation created</h1>
    <p>You have invited <strong>${escapeHtml(invitation.email)}</strong> to
    <strong>${escapeHtml(invitation.workspaceName)}</strong> with the
    <strong>${escapeHtml(invitation.role)}</strong> role.</p>
    <p>Share this single-acceptance invitation link with the intended recipient. It expires
    ${escapeHtml(new Date(invitation.expiresAt).toISOString())}. The link is shown only once.</p>
    <label for="invite-url">Invitation link</label>
    <input id="invite-url" type="text" readonly value="${escapeHtml(invitation.inviteUrl)}">
    <p class="meta">No membership is created until the recipient signs in with the invited verified email and explicitly accepts.</p>
    <p><a href="/account">Return to CASEFILE account</a></p>`;
  return pageShell("Invitation created", content);
}

function renderAcceptPage(invitation) {
  let content;
  if (!invitation.emailVerified) {
    content = `<h1>Verify your email first</h1>
      <p>This workspace invitation can only be accepted by an authenticated CASEFILE account with a verified email address.</p>
      <p><a href="/account?returnTo=%2Finvitations%2Faccept">Return to account sign-in</a></p>`;
  } else if (!invitation.emailMatches) {
    content = `<h1>This invitation is for another account</h1>
      <p>The invitation was sent to <strong>${escapeHtml(maskEmail(invitation.invitedEmail))}</strong>.
      You are signed in with a different verified email address.</p>
      <form method="post" action="/auth/logout"><button type="submit">Sign out</button></form>
      <p><a href="/invitations/accept">Continue after signing in with the invited email</a></p>`;
  } else {
    content = `<h1>Accept workspace invitation</h1>
      <p>You are accepting an invitation to join <strong>${escapeHtml(invitation.workspaceName)}</strong>
      with the <strong>${escapeHtml(invitation.role)}</strong> role.</p>
      <p>Verified account: <strong>${escapeHtml(invitation.invitedEmail)}</strong></p>
      <p class="meta">Access begins only after you explicitly accept. The workspace owner can later change or revoke your membership.</p>
      <form method="post" action="/api/workspace-invitations/accept">
        <button type="submit">Accept invitation</button>
      </form>`;
  }
  return pageShell("Accept workspace invitation", content);
}

function renderInvalidPage() {
  return pageShell("Invitation unavailable", `<h1>Invitation unavailable</h1>
    <p>This invitation is invalid, expired, revoked, or has already been accepted.</p>
    <p><a href="/account">Return to CASEFILE</a></p>`);
}

export function createWorkspaceInvitationHandlers({ service, appBaseUrl } = {}) {
  if (!service || typeof service.create !== "function"
    || typeof service.exchangeToken !== "function"
    || typeof service.preview !== "function"
    || typeof service.accept !== "function"
    || typeof service.revoke !== "function") {
    throw new TypeError("A complete workspace-invitation service is required");
  }
  const base = new URL(appBaseUrl);
  const secureCookie = base.protocol === "https:";

  return Object.freeze({
    async create(req, res, next) {
      try {
        if (!sameOrigin(req, base)) return res.status(403).send("Request origin rejected.");
        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)
          || Object.keys(req.body).some((key) => !["email", "role"].includes(key))
          || typeof req.body.email !== "string" || typeof req.body.role !== "string") {
          return res.status(400).send("Invalid workspace invitation request.");
        }
        const invitation = await service.create({
          request: req,
          workspaceId: req.params.workspaceId,
          email: req.body.email,
          role: req.body.role,
        });
        return safeHtml(res, renderCreatedPage(invitation), 201);
      } catch (error) {
        if (error?.code) return safeError(res, error);
        return next(error);
      }
    },

    async acceptPage(req, res, next) {
      try {
        if (typeof req.query.token === "string" && req.query.token) {
          const cookieToken = await service.exchangeToken({ token: req.query.token });
          res.set("Cache-Control", "no-store").set("Referrer-Policy", "no-referrer");
          setInvitationCookie(res, cookieToken, secureCookie);
          return res.redirect(303, "/invitations/accept");
        }
        const cookieToken = readCookie(req, COOKIE_NAME);
        if (!cookieToken) return safeHtml(res, renderInvalidPage(), 410);
        const session = await req.auth0?.client?.getSession();
        if (typeof session?.user?.sub !== "string") {
          return res.redirect(303, "/account?notice=invitation-pending&returnTo=%2Finvitations%2Faccept");
        }
        const invitation = await service.preview({ request: req, cookieToken });
        return safeHtml(res, renderAcceptPage(invitation));
      } catch (error) {
        if (error?.code === "INVALID_INVITATION_TOKEN") {
          clearInvitationCookie(res, secureCookie);
          return safeHtml(res, renderInvalidPage(), 410);
        }
        if (error?.code) return safeError(res, error);
        return next(error);
      }
    },

    async accept(req, res, next) {
      try {
        if (!sameOrigin(req, base)) return res.status(403).send("Request origin rejected.");
        if (req.body && Object.keys(req.body).length) {
          return res.status(400).send("Invitation acceptance does not accept client-supplied identity or role data.");
        }
        const cookieToken = readCookie(req, COOKIE_NAME);
        const result = await service.accept({ request: req, cookieToken });
        clearInvitationCookie(res, secureCookie);
        return res.redirect(303, "/account?notice=invitation-accepted&workspaceId=" + encodeURIComponent(result.workspaceId));
      } catch (error) {
        if (error?.code) return safeError(res, error);
        return next(error);
      }
    },

    async revoke(req, res, next) {
      try {
        if (!sameOrigin(req, base)) return res.status(403).send("Request origin rejected.");
        if (req.body && Object.keys(req.body).length) {
          return res.status(400).send("Invitation revocation does not accept client-supplied data.");
        }
        await service.revoke({
          request: req,
          workspaceId: req.params.workspaceId,
          invitationId: req.params.invitationId,
        });
        return res.redirect(303, "/account?notice=invitation-revoked");
      } catch (error) {
        if (error?.code) return safeError(res, error);
        return next(error);
      }
    },
  });
}
