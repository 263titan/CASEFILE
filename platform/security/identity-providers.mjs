/**
 * CASEFILE's allowlisted external identity-provider catalogue.
 *
 * This is configuration policy only. It does not authenticate users, create
 * sessions, or imply that a provider is enabled in a tenant. The host must
 * complete OAuth/OIDC using a maintained server SDK and issue its own secure
 * application session before creating a trusted workspace request context.
 */

export const IDENTITY_CONNECTIONS = Object.freeze({
  github: "github",
  google: "google-oauth2",
  facebook: "facebook",
  database: "Username-Password-Authentication",
});

const providerDefinitions = Object.freeze([
  {
    id: "github",
    label: "GitHub",
    kind: "social",
    connection: IDENTITY_CONNECTIONS.github,
    registration: true,
    login: true,
  },
  {
    id: "google",
    label: "Google",
    kind: "social",
    connection: IDENTITY_CONNECTIONS.google,
    registration: true,
    login: true,
  },
  {
    id: "facebook",
    label: "Facebook",
    kind: "social",
    connection: IDENTITY_CONNECTIONS.facebook,
    registration: true,
    login: true,
  },
  {
    id: "email-password",
    label: "Email and password",
    kind: "database",
    connection: IDENTITY_CONNECTIONS.database,
    registration: true,
    login: true,
    emailRequiredAtRegistration: true,
  },
  {
    id: "username-password",
    label: "Username and password",
    kind: "database",
    connection: IDENTITY_CONNECTIONS.database,
    registration: true,
    login: true,
    emailRequiredAtRegistration: true,
    note: "Username is a login identifier; the hosted database connection still requires an email address at registration for verification and recovery.",
  },
  {
    id: "chatgpt",
    label: "ChatGPT",
    kind: "oidc",
    connection: null,
    registration: true,
    login: true,
    approvalRequired: true,
  },
]);

const allowedConnections = new Set(Object.values(IDENTITY_CONNECTIONS));

function validHostname(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(`https://${value}`);
    return url.hostname === value && !url.port && !url.username && !url.password;
  } catch {
    return false;
  }
}

/**
 * Return only public, display-safe provider readiness.
 *
 * enabledConnections must come from trusted server configuration or a verified
 * Auth0 tenant configuration. Never accept it from a browser request.
 */
export function createIdentityProviderCatalogue({
  auth0Domain,
  auth0ClientId,
  enabledConnections = [],
  openAIClientId,
  openAIApprovalStatus = "not_requested",
  openAIRedirectUri,
} = {}) {
  if (!Array.isArray(enabledConnections)
    || enabledConnections.some((connection) => !allowedConnections.has(connection))) {
    throw new TypeError("Identity connections must use the CASEFILE allowlist");
  }

  const auth0Ready = validHostname(auth0Domain)
    && typeof auth0ClientId === "string"
    && auth0ClientId.trim().length > 0;

  const enabled = new Set(enabledConnections);
  const databaseEnabled = auth0Ready && enabled.has(IDENTITY_CONNECTIONS.database);

  return Object.freeze(providerDefinitions.map((definition) => {
    if (definition.id === "chatgpt") {
      let validRedirect = false;
      try {
        const redirect = new URL(openAIRedirectUri);
        validRedirect = redirect.protocol === "https:"
          && Boolean(redirect.hostname)
          && !redirect.username
          && !redirect.password
          && !redirect.hash;
      } catch {
        validRedirect = false;
      }
      const approved = openAIApprovalStatus === "approved"
        && typeof openAIClientId === "string"
        && openAIClientId.trim().length > 0
        && validRedirect;
      return Object.freeze({
        id: definition.id,
        label: definition.label,
        kind: definition.kind,
        registration: definition.registration,
        login: definition.login,
        enabled: approved,
        status: approved ? "configured" : "approval_required",
      });
    }

    const connectionEnabled = definition.kind === "database"
      ? databaseEnabled
      : auth0Ready && enabled.has(definition.connection);

    return Object.freeze({
      id: definition.id,
      label: definition.label,
      kind: definition.kind,
      registration: definition.registration,
      login: definition.login,
      enabled: connectionEnabled,
      status: connectionEnabled ? "configured" : "not_configured",
      ...(definition.emailRequiredAtRegistration
        ? { emailRequiredAtRegistration: true }
        : {}),
      ...(definition.note ? { note: definition.note } : {}),
    });
  }));
}

/**
 * Resolve a browser-requested method to a configured, allowlisted connection.
 * The result contains no arbitrary URL or user-controlled redirect target.
 */
export function resolveIdentityMethod(catalogue, methodId) {
  if (!Array.isArray(catalogue)) throw new TypeError("A provider catalogue is required");
  const method = catalogue.find((entry) => entry.id === methodId);
  if (!method || method.enabled !== true) {
    return Object.freeze({ ok: false, error: "identity_method_unavailable" });
  }

  if (method.id === "chatgpt") {
    return Object.freeze({ ok: true, provider: "chatgpt-oidc" });
  }

  const connection = method.id === "email-password" || method.id === "username-password"
    ? IDENTITY_CONNECTIONS.database
    : IDENTITY_CONNECTIONS[method.id];

  if (!allowedConnections.has(connection)) {
    return Object.freeze({ ok: false, error: "identity_method_unavailable" });
  }

  return Object.freeze({ ok: true, provider: "auth0", connection });
}
