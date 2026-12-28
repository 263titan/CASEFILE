const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const STATUS = Object.freeze({
  UNAUTHENTICATED: 401,
  VERIFIED_EMAIL_REQUIRED: 403,
  FORBIDDEN: 403,
  INVALID_WORKSPACE: 400,
  INVALID_INVITATION_EMAIL: 400,
  INVALID_INVITATION_ROLE: 400,
  INVITATION_ALREADY_PENDING: 409,
  INVALID_INVITATION: 404,
  INVITATION_DELIVERY_FAILED: 503,
});

function sameOrigin(req, base) {
  return typeof req.get("origin") === "string" && req.get("origin") === base.origin;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function safeError(res, error) {
  const status = STATUS[error?.code] ?? 503;
  return res.set("cache-control", "no-store").status(status).json({
    error: STATUS[error?.code] ? error.code.toLowerCase() : "invitation_service_unavailable",
  });
}

export function createWorkspaceInvitationHandlers({ service, appBaseUrl } = {}) {
  if (!service || typeof service.invite !== "function" || typeof service.accept !== "function") {
    throw new TypeError("A complete workspace invitation service is required");
  }
  const base = new URL(appBaseUrl);

  return Object.freeze({
    async create(req, res, next) {
      try {
        if (!sameOrigin(req, base)) return res.status(403).send("Request origin rejected.");
        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)
          || Object.keys(req.body).some((key) => !["email", "role"].includes(key))
          || typeof req.params.workspaceId !== "string"
          || typeof req.body.email !== "string"
          || typeof req.body.role !== "string") {
          return res.status(400).send("Invalid workspace invitation request.");
        }
        const invitation = await service.invite({
          request: req,
          workspaceId: req.params.workspaceId,
          email: req.body.email,
          role: req.body.role,
        });
        return res.set("cache-control", "no-store").status(202).json({
          data: { id: invitation.id, role: invitation.role, expiresAt: invitation.expiresAt },
        });
      } catch (error) {
        if (error?.code) return safeError(res, error);
        return next(error);
      }
    },

    async acceptancePage(req, res) {
      const token = typeof req.query.token === "string" && TOKEN.test(req.query.token)
        ? req.query.token
        : "";
      res.set({
        "cache-control": "no-store",
        "content-type": "text/html; charset=utf-8",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "x-frame-options": "DENY",
        "content-security-policy": "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      });
      if (!token) return res.status(404).send("<!doctype html><html lang=\"en\"><title>Invitation unavailable</title><p>This invitation is invalid or expired.</p></html>");
      return res.status(200).send(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"robots\" content=\"noindex,nofollow\"><title>Accept workspace invitation — CASEFILE</title><link rel=\"stylesheet\" href=\"/account.css\"></head>" +
        "<body><main class=\"auth-shell\"><section class=\"auth-card\"><p class=\"eyebrow\">PRIVATE RESEARCH WORKSPACE</p><h1>Accept invitation<span>.</span></h1>" +
        "<p class=\"intro\">Sign in to the CASEFILE account whose verified email received this invitation. Acceptance grants only the invited workspace role.</p>" +
        "<form method=\"post\" action=\"/api/workspace-invitations/accept\"><input type=\"hidden\" name=\"token\" value=\"" + escapeHtml(token) + "\"><button type=\"submit\">Accept invitation</button></form>" +
        "<p class=\"security-note\">This invitation cannot grant ownership or access to any other workspace.</p></section></main></body></html>",
      );
    },

    async accept(req, res, next) {
      try {
        if (!sameOrigin(req, base)) return res.status(403).send("Request origin rejected.");
        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)
          || Object.keys(req.body).some((key) => key !== "token")
          || typeof req.body.token !== "string" || !TOKEN.test(req.body.token)) {
          return res.status(404).send("This invitation is invalid or expired.");
        }
        const membership = await service.accept({ request: req, token: req.body.token });
        return res.redirect(303, "/account?notice=invitation-accepted&workspaceId=" + encodeURIComponent(membership.workspaceId));
      } catch (error) {
        if (error?.code) return safeError(res, error);
        return next(error);
      }
    },
  });
}
