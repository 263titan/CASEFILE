const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const STATUS = Object.freeze({
  UNAUTHENTICATED: 401,
  FRESH_AUTH_REQUIRED: 401,
  INVALID_LINK_PROVIDER: 400,
  INVALID_LINK_ATTEMPT: 400,
  TOO_MANY_LINK_ATTEMPTS: 429,
  LINK_PROOF_REJECTED: 403,
  LINK_ATTEMPT_EXPIRED_OR_INVALID: 409,
  SECONDARY_IDENTITY_CHANGED: 409,
  PRIMARY_IDENTITY_CHANGED: 409,
  SECONDARY_ACCOUNT_HAS_MULTIPLE_IDENTITIES: 409,
  SECONDARY_ACCOUNT_HAS_WORKSPACE_DATA: 409,
});

function sameOrigin(req, base) {
  return typeof req.get("origin") === "string" && req.get("origin") === base.origin;
}

function safeError(res, error) {
  const status = STATUS[error?.code] ?? 503;
  return res.set("cache-control", "no-store").status(status).json({
    error: STATUS[error?.code] ? error.code.toLowerCase() : "identity_link_unavailable",
  });
}

export function createAccountLinkingHandlers({ service, appBaseUrl } = {}) {
  if (!service || typeof service.begin !== "function"
    || typeof service.completeSecondary !== "function"
    || typeof service.pendingForPrimary !== "function"
    || typeof service.confirm !== "function") {
    throw new TypeError("A complete account-linking service is required");
  }
  const base = new URL(appBaseUrl);

  return Object.freeze({
    async start(req, res, next) {
      try {
        if (!sameOrigin(req, base)) return res.status(403).send("Request origin rejected.");
        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)
          || Object.keys(req.body).some((key) => key !== "provider")
          || typeof req.body.provider !== "string") {
          return res.status(400).send("Invalid identity-link request.");
        }
        const attempt = await service.begin({ request: req, provider: req.body.provider });
        const client = req.auth0?.client;
        if (!client || typeof client.startInteractiveLogin !== "function") {
          return res.status(503).send("Identity service is unavailable.");
        }
        const authorizationUrl = await client.startInteractiveLogin({
          authorizationParams: {
            connection: attempt.connection,
            redirect_uri: new URL("/auth/callback", base).href,
            scope: "openid profile email",
            prompt: "login",
            max_age: 0,
          },
          appState: { returnTo: attempt.returnTo },
        });
        if (!authorizationUrl || authorizationUrl.protocol !== "https:") {
          throw new Error("Identity provider returned an invalid authorization URL");
        }
        return res.redirect(303, authorizationUrl.href);
      } catch (error) {
        if (error?.code) return safeError(res, error);
        return next(error);
      }
    },

    async completeSecondary(req, res, next) {
      try {
        const attemptId = req.query.attemptId;
        if (typeof attemptId !== "string" || !UUID.test(attemptId)) {
          return res.status(400).send("Invalid identity-link attempt.");
        }
        await service.completeSecondary({ request: req, attemptId });
        const client = req.auth0?.client;
        if (!client || typeof client.logout !== "function") {
          return res.status(503).send("Identity service is unavailable.");
        }
        const returnTo = new URL(
          "/account?notice=link-secondary-verified&linkAttemptId=" + encodeURIComponent(attemptId),
          base,
        ).href;
        const logoutUrl = await client.logout({ returnTo });
        if (!logoutUrl || logoutUrl.protocol !== "https:") {
          throw new Error("Identity provider returned an invalid logout URL");
        }
        return res.redirect(303, logoutUrl.href);
      } catch (error) {
        if (error?.code) return safeError(res, error);
        return next(error);
      }
    },

    async confirm(req, res, next) {
      try {
        if (!sameOrigin(req, base)) return res.status(403).send("Request origin rejected.");
        if (req.body && Object.keys(req.body).length) {
          return res.status(400).send("Identity-link confirmation does not accept client-supplied identity data.");
        }
        const attemptId = req.params.attemptId;
        await service.confirm({ request: req, attemptId });
        return res.redirect(303, "/account?notice=account-linked");
      } catch (error) {
        if (error?.code) return safeError(res, error);
        return next(error);
      }
    },
  });
}
