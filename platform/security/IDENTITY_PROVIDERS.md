# CASEFILE identity and account access architecture

## Decision

Use **Auth0 as the primary identity broker** for the private Obsidian Record
workbench. Auth0 can centralize GitHub, Google, Facebook, email/password, and
a username-enabled database connection without CASEFILE storing social-provider
credentials or application passwords.

The workbench remains a separate private application. The public Astro/GitHub
Pages archive must never host authentication callbacks, sessions, credentials,
private APIs, or workspace data.

This repository currently contains a static workbench interface preview and
provider-neutral request-context primitives. It does **not** contain a deployed
server runtime or a configured Auth0 tenant. The catalogue module added
alongside this decision is a fail-closed configuration policy, not a login
implementation.

## Supported methods

- **GitHub:** Auth0 GitHub social connection; OAuth redirect.
- **Google:** Auth0 Google social connection; OAuth redirect.
- **Facebook:** Auth0 Facebook social connection; OAuth redirect.
- **Email and password:** Auth0 database connection; hosted signup/login.
- **Username and password:** the same Auth0 database connection with username
  enabled. Username is a login identifier; email remains required at
  registration.
- **ChatGPT:** separate OpenAI Sign in with ChatGPT OIDC integration. Approval
  and client provisioning are required before it can be enabled.

Auth0's hosted database connection supports username as a login identifier,
but its "Requires Username" registration flow also requires an email address.
That email is used for verification and account recovery. CASEFILE must not
claim to offer email-free username registration on this configuration. A
genuinely email-free account model would require a separately reviewed identity
store and recovery design; do not emulate it with fabricated email addresses.

## ChatGPT sign-in status

OpenAI documents Sign in with ChatGPT as OAuth 2.0 Authorization Code + PKCE
and OpenID Connect. Website identity integration is currently limited to
selected commercial partners. A CASEFILE integration needs OpenAI approval,
an application OAuth client ID, an exact HTTPS callback URL, issuer metadata,
and the registered token-endpoint authentication method.

The provider catalogue remains disabled until approval, client ID, and HTTPS
callback URL are all configured. Until those are obtained, the ChatGPT option
must remain unavailable—not a decorative button and not a guessed OAuth
endpoint.

Identity-only scopes are `openid profile email`. They do not grant access to
ChatGPT conversations, memories, files, or billing information. CASEFILE must
not request or imply those permissions for ordinary login.

## Required production flow

1. The browser navigates to the server-side Auth0 authorization route.
2. Auth0 performs the selected social or database authentication using
   Authorization Code flow and PKCE where applicable.
3. The backend validates the callback, state, nonce, issuer, audience,
   signature, and expiry through a maintained Auth0 SDK.
4. The backend creates its own opaque, revocable application session.
5. The browser receives only a `Secure; HttpOnly; SameSite=Lax` session cookie.
   No access token, refresh token, provider secret, or password is written to
   localStorage or sessionStorage.
6. Each private API request verifies the session and reloads active workspace
   membership from PostgreSQL. The existing
   `createWorkspaceRequestContext` and `authorizeWorkspaceAction` policy
   remain authoritative for workspace access.
7. Logout revokes the application session and uses the provider's supported
   logout flow. Password reset and email verification remain provider-managed.

Social identities must be linked only after a user proves control of both
accounts. Never auto-link accounts solely because their email strings match.
A verified email claim is useful profile data, not a substitute for an
explicit account-linking ceremony.

## Required tenant configuration

Create a regular web application in Auth0 for the private workbench. Enable
only the required connections:

- GitHub social connection;
- Google social connection;
- Facebook social connection;
- database connection with username enabled.

Register exact development, staging, and production callback/logout URLs.
Do not use wildcard callback URLs. Enable email verification, password reset,
breached-password detection, brute-force protection, bot detection where
available, and MFA for privileged workspace roles. Apply the least necessary
API scopes.

Provider credentials belong only in Auth0's connection configuration and the
server secret manager. Never commit them, place them in public GitHub Actions
variables, or expose them in browser code.

## Deployment blockers

Before production activation, CASEFILE still needs:

- an approved Auth0 tenant and regular web application;
- provider OAuth credentials and connection enablement;
- a deployed server-side BFF/runtime with a maintained Auth0 session SDK;
- durable session storage, revocation, CSRF/origin protection, rate limits,
  and security logging;
- email delivery configuration and tested verification/password-reset
  templates;
- PostgreSQL user-to-workspace membership provisioning and invitation
  acceptance;
- exact callback URLs and production secret-manager configuration;
- independent security review and end-to-end tests for login, logout, account
  linking, recovery, session expiry, and workspace isolation.

No login method is considered live merely because its provider appears in a UI
or configuration file.

## Local policy module

`identity-providers.mjs` exposes only configured, allowlisted provider methods.
It never returns secrets and fails closed when Auth0 or OpenAI configuration
is missing. It is deliberately separate from session verification and
workspace authorization.
