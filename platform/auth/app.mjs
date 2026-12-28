import express from "express";
import { createAuth0 } from "@auth0/auth0-express";
import { Pool } from "pg";
import { createIdentityProviderCatalogue } from "../security/identity-providers.mjs";
import { createPostgresAuthSessionStore } from "./postgres-session-store.mjs";
import { createAuthHandlers } from "./auth-handlers.mjs";

function required(env, key, minimumLength = 1) {
  const value = env[key];
  if (typeof value !== "string" || value.length < minimumLength) {
    throw new Error("Missing or invalid required configuration: " + key);
  }
  return value;
}

function parseConnections(value) {
  if (!value) return [];
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

export function createCasefileAuthServer({
  env = process.env,
  PoolClass = Pool,
  createAuth0Middleware = createAuth0,
} = {}) {
  const appBaseUrl = new URL(required(env, "APP_BASE_URL"));
  if (appBaseUrl.protocol !== "https:" && appBaseUrl.hostname !== "localhost") {
    throw new Error("APP_BASE_URL must use HTTPS outside localhost");
  }
  if (appBaseUrl.pathname !== "/" || appBaseUrl.search || appBaseUrl.hash) {
    throw new Error("APP_BASE_URL must be an origin without a path, query or fragment");
  }

  const domain = required(env, "AUTH0_DOMAIN");
  const clientId = required(env, "AUTH0_CLIENT_ID");
  const clientSecret = required(env, "AUTH0_CLIENT_SECRET");
  const sessionSecret = required(env, "AUTH0_SESSION_SECRET", 64);
  const databaseUrl = required(env, "DATABASE_URL");
  const encryptionKey = required(env, "CASEFILE_SESSION_ENCRYPTION_KEY");
  const catalogue = createIdentityProviderCatalogue({
    auth0Domain: domain,
    auth0ClientId: clientId,
    enabledConnections: parseConnections(env.AUTH0_ENABLED_CONNECTIONS),
    openAIClientId: env.OPENAI_SIGNIN_CLIENT_ID,
    openAIApprovalStatus: env.OPENAI_SIGNIN_APPROVAL_STATUS,
    openAIRedirectUri: env.OPENAI_SIGNIN_REDIRECT_URI,
  });

  const pool = new PoolClass({
    connectionString: databaseUrl,
    max: 12,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 10000,
    application_name: "casefile-private-auth",
    ...(env.PGSSL === "require" ? { ssl: { rejectUnauthorized: true } } : {}),
  });
  const sessionStore = createPostgresAuthSessionStore({
    pool,
    encryptionKey,
    sessionLifetimeSeconds: 3 * 24 * 60 * 60,
  });

  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set({
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "permissions-policy": "camera=(), microphone=(), geolocation=()",
    });
    next();
  });

  app.use(createAuth0Middleware({
    domain,
    clientId,
    clientSecret,
    appBaseUrl: appBaseUrl.origin,
    sessionSecret,
    sessionStore,
    mountRoutes: true,
    routes: { login: false, logout: false },
    backchannelLogout: true,
    session: {
      absoluteDuration: 3 * 24 * 60 * 60,
      inactivityDuration: 12 * 60 * 60,
      rolling: true,
      cookieOptions: {
        httpOnly: true,
        secure: appBaseUrl.protocol === "https:",
        sameSite: "lax",
        path: "/",
      },
    },
  }));

  const handlers = createAuthHandlers({ catalogue, appBaseUrl: appBaseUrl.origin });
  app.get("/", (req, res) => res.redirect(303, "/account"));
  app.get("/account.css", (req, res) => {
    res.set("cache-control", "public, max-age=300");
    res.sendFile(new URL("./account.css", import.meta.url).pathname);
  });
  app.get("/account", handlers.account);
  app.get("/auth/start/:method", handlers.startLogin);
  app.post("/auth/logout", handlers.logout);
  app.get("/api/session", handlers.session);

  app.get("/health", async (req, res) => {
    try {
      await pool.query("SELECT 1");
      res.set("cache-control", "no-store").status(200).json({ status: "ok" });
    } catch {
      res.set("cache-control", "no-store").status(503).json({ status: "unavailable" });
    }
  });

  app.use((error, req, res, next) => {
    // Never return provider errors, tokens, database messages or stack traces.
    if (res.headersSent) return next(error);
    res.set("cache-control", "no-store");
    return res.status(503).send("The identity service could not complete this request. Please try again.");
  });

  return Object.freeze({ app, pool, catalogue, sessionStore });
}
