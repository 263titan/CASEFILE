import { resolveIdentityMethod } from "../security/identity-providers.mjs";
import { renderAccountPage } from "./account-page.mjs";
import { listUserWorkspaces } from "./workspace-service.mjs";

const SAFE_RETURN_PATHS = new Set(["/", "/account", "/invitations/accept"]);
const LINK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function safeReturnPath(value) {
  return typeof value === "string" && SAFE_RETURN_PATHS.has(value) ? value : "/account";
}

function json(res, status, value) {
  res.set({
    "cache-control": "private, no-store, max-age=0",
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  return res.status(status).json(value);
}

export function createAuthHandlers({ catalogue, appBaseUrl, pool, accountLinkingService = null, workspaceInvitationService = null } = {}) {
  if (!Array.isArray(catalogue)) throw new TypeError("A trusted identity provider catalogue is required");
  const base = new URL(appBaseUrl);
  if (base.protocol !== "https:" && base.hostname !== "localhost") {
    throw new TypeError("The private account runtime requires HTTPS outside localhost");
  }

  return Object.freeze({
    async account(req, res, next) {
      let user = null;
      let workspaces = [];
      let pendingLink = null;
      const linkAttemptId = typeof req.query.linkAttemptId === "string" && LINK_ID.test(req.query.linkAttemptId)
        ? req.query.linkAttemptId
        : "";
      const returnTo = safeReturnPath(req.query.returnTo);
      try {
        const session = await req.auth0?.client?.getSession();
        user = session?.user ?? null;
        if (user) {
          workspaces = await listUserWorkspaces({ request: req, pool });
          if (workspaceInvitationService) {
            workspaces = await Promise.all(workspaces.map(async (workspace) => {
              if (workspace.role !== "owner" && workspace.role !== "administrator") return workspace;
              const invitations = await workspaceInvitationService.listForWorkspace({
                request: req,
                workspaceId: workspace.id,
              });
              return { ...workspace, invitations };
            }));
          }
          if (linkAttemptId && accountLinkingService) {
            pendingLink = await accountLinkingService.pendingForPrimary({ request: req, attemptId: linkAttemptId });
          }
        }
      } catch (error) {
        return next(error);
      }
      const mode = req.query.mode === "signup" ? "signup" : "login";
      const notice = req.query.notice === "signed-out"
        ? "signed-out"
        : req.query.notice === "authenticated"
          ? "authenticated"
          : req.query.notice === "provider-unavailable"
            ? "provider-unavailable"
            : req.query.notice === "workspace-created"
              ? "workspace-created"
              : req.query.notice === "link-secondary-verified"
                ? "link-secondary-verified"
                : req.query.notice === "account-linked"
                  ? "account-linked"
                  : req.query.notice === "invitation-pending"
                    ? "invitation-pending"
                    : req.query.notice === "invitation-accepted"
                      ? "invitation-accepted"
                      : req.query.notice === "invitation-revoked"
                        ? "invitation-revoked"
                        : "";
      res.set({
        "cache-control": "private, no-store, max-age=0",
        "content-type": "text/html; charset=utf-8",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "x-frame-options": "DENY",
        "content-security-policy": "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      });
      return res.status(200).send(renderAccountPage({
        catalogue, mode, notice, user, workspaces, linkAttemptId, returnTo, pendingLink,
        linkingEnabled: Boolean(accountLinkingService),
      }));
    },

    async startLogin(req, res, next) {
      try {
        const methodId = req.params.method;
        const resolved = resolveIdentityMethod(catalogue, methodId);
        // ChatGPT uses a separate OpenID Connect client and is intentionally
        // not routed through Auth0's social-connection parameter.
        if (!resolved.ok || resolved.provider !== "auth0") {
          return res.redirect(303, "/account?notice=provider-unavailable");
        }
        const mode = req.query.mode === "signup" ? "signup" : "login";
        const linkAttemptId = typeof req.query.linkAttemptId === "string" && LINK_ID.test(req.query.linkAttemptId)
          ? req.query.linkAttemptId
          : "";
        const client = req.auth0?.client;
        if (!client || typeof client.startInteractiveLogin !== "function") {
          return res.status(503).send("Identity service is unavailable.");
        }
        const callback = new URL("/auth/callback", base).href;
        const authorizationUrl = await client.startInteractiveLogin({
          authorizationParams: {
            connection: resolved.connection,
            redirect_uri: callback,
            scope: "openid profile email",
            ...(mode === "signup" && !linkAttemptId ? { screen_hint: "signup" } : {}),
            ...(linkAttemptId ? { prompt: "login", max_age: 0 } : {}),
          },
          appState: {
            returnTo: linkAttemptId
              ? "/account?linkAttemptId=" + encodeURIComponent(linkAttemptId)
              : safeReturnPath(req.query.returnTo),
          },
        });
        if (!authorizationUrl || authorizationUrl.protocol !== "https:") {
          throw new Error("Identity provider returned an invalid authorization URL");
        }
        return res.redirect(303, authorizationUrl.href);
      } catch (error) {
        return next(error);
      }
    },

    async logout(req, res, next) {
      try {
        const origin = req.get("origin");
        if (!origin || origin !== base.origin) return res.status(403).send("Request origin rejected.");
        const client = req.auth0?.client;
        if (!client || typeof client.logout !== "function") {
          return res.status(503).send("Identity service is unavailable.");
        }
        const logoutUrl = await client.logout({
          returnTo: new URL("/account?notice=signed-out", base).href,
        });
        if (!logoutUrl || logoutUrl.protocol !== "https:") {
          throw new Error("Identity provider returned an invalid logout URL");
        }
        return res.redirect(303, logoutUrl.href);
      } catch (error) {
        return next(error);
      }
    },

    async session(req, res, next) {
      try {
        const session = await req.auth0?.client?.getSession();
        const user = session?.user;
        if (!user || typeof user.sub !== "string") return json(res, 401, { error: "unauthenticated" });
        return json(res, 200, {
          data: {
            authenticated: true,
            subject: user.sub,
            name: typeof user.name === "string" ? user.name : null,
            email: typeof user.email === "string" ? user.email : null,
            emailVerified: user.email_verified === true,
            picture: typeof user.picture === "string" ? user.picture : null,
          },
        });
      } catch (error) {
        return next(error);
      }
    },
  });
}
