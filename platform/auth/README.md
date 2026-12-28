# CASEFILE private identity runtime

This is the server-only identity entry point for the Obsidian Record workbench.
It must be deployed to a private Node.js runtime with a private PostgreSQL
database. It must never be bundled into Astro or GitHub Pages.

## Identity and access boundary

Auth0 verifies the external identity. CASEFILE maps the verified provider
subject to an internal UUID, then independently loads active membership for
the requested workspace. Email is profile metadata only; it is never a
membership key and matching email addresses never merge identities.

A successful login grants no workspace membership. The account entry screen
offers sign-in and registration; after registration, a user must be explicitly
granted or create a workspace through a separately authorized workflow. This
runtime does not silently create memberships or grant access to existing
investigations.

## Runtime dependencies

Dependencies are pinned to exact published stable releases:

- `@auth0/auth0-express` 1.0.1 — official Auth0 Express web SDK.
- `express` 5.3.0 — active Express major release.
- `pg` 8.23.1 — PostgreSQL driver.

Install and run from this directory:

```sh
npm install
npm test
npm start
```

## Required environment

Set these values in the private runtime secret manager. Never commit them or
paste them into source control.

- `APP_BASE_URL`: HTTPS origin of the private workbench, no path.
- `AUTH0_DOMAIN`: Auth0 tenant hostname, without scheme or path.
- `AUTH0_CLIENT_ID`: Regular Web Application client ID.
- `AUTH0_CLIENT_SECRET`: Regular Web Application client secret.
- `AUTH0_SESSION_SECRET`: at least 64 characters of cryptographically random
  secret material used by the Auth0 SDK.
- `CASEFILE_SESSION_ENCRYPTION_KEY`: base64 encoding of exactly 32 random
  bytes, used for AES-256-GCM encryption of database session payloads.
- `DATABASE_URL`: private PostgreSQL connection string.
- `AUTH0_ENABLED_CONNECTIONS`: comma-separated, explicitly enabled Auth0
  connection identifiers, for example:
  `github,google-oauth2,facebook,Username-Password-Authentication`.
- `PGSSL=require`: mandatory outside localhost; TLS certificate validation remains enabled.
- `PORT`: optional listening port, defaults to 3000.

The Auth0 session encryption secret and CASEFILE database encryption key must
be independently generated and rotated. Do not reuse the same key material.
Rotating the CASEFILE database key currently invalidates all persisted sessions;
revoke the session table as part of the rotation window.

Generate a 32-byte database encryption key with:

```sh
openssl rand -base64 32
```

Generate the Auth0 session secret with:

```sh
openssl rand -hex 64
```

## Auth0 application configuration

Create a Regular Web Application. Register exact callback and logout URLs:

- Allowed Callback URL: `https://YOUR_PRIVATE_HOST/auth/callback`
- Allowed Logout URL: `https://YOUR_PRIVATE_HOST/account?notice=signed-out`

Enable only the intended social and database connections. For username login,
enable username on the Auth0 database connection. Its hosted registration
requires an email address for verification and recovery.

The UI never handles passwords directly. Email/password and username/password
credentials are entered only on Auth0 hosted authentication pages. For database
connection identities, CASEFILE refuses to establish its internal session until
the Auth0 email claim is verified. Password recovery is also completed there.
Verification and recovery email templates,
delivery provider and anti-abuse settings must be configured and tested in the
Auth0 tenant before production.

ChatGPT remains unavailable in this runtime. It requires a separately
implemented OpenID Connect client and OpenAI partner approval; it must not be
routed through an Auth0 social connection.

## Stateful session security

The Auth0 SDK is configured with a stateful PostgreSQL session adapter, its
built-in authorization callback and back-channel logout routes, and an atomic
session-update method that prevents a rolling write from resurrecting a
concurrently logged-out session. The browser cookie
contains an encrypted session reference; session contents and OAuth tokens are
AES-256-GCM encrypted before PostgreSQL storage. The database stores an HMAC of
the session identifier, not the raw identifier.

Sessions have a three-day absolute lifetime and a twelve-hour inactivity
window. Logout delegates to the Auth0 SDK, which clears the application session
and performs its supported refresh-token revocation behavior. Back-channel
logout removes sessions by verified provider `sid` and/or subject.

The identity and session tables are server-only. Grant the private runtime role
only these privileges:

- `casefile_users`: SELECT and INSERT.
- `casefile_user_identities`: SELECT, INSERT and UPDATE.
- `casefile_auth_sessions`: SELECT, INSERT, UPDATE and DELETE.
- `casefile_workspace_memberships`: SELECT and INSERT for explicit owner membership.
- `casefile_workspaces`: SELECT and INSERT for explicit individual-workspace creation.
- `casefile_audit_events`: INSERT only for the workspace-creation audit event.
- EXECUTE on `casefile_has_workspace_access(uuid, text[])` and
  `casefile_is_workspace_owner(uuid)` for RLS-backed membership operations.

Do not expose these tables through PostgREST or any browser-facing database
credential. Migration 004 revokes PUBLIC access; deployment must explicitly
grant the dedicated runtime role. Keep the role non-owner and without
BYPASSRLS.

## Routes

- `GET /account?mode=login`: sign-in entry screen.
- `GET /account?mode=signup`: registration entry screen.
- `GET /auth/start/:method`: allowlisted Auth0 connection redirect.
- `GET /auth/callback`: Auth0 authorization-code callback handled by the SDK.
- `POST /auth/logout`: same-origin logout.
- `GET /api/session`: minimal profile claims only; no tokens.
- `GET /api/workspaces`: active memberships for the verified internal user only.
- `POST /api/workspaces`: explicit creation of a private individual workspace,
  owner membership and audit event in one transaction.
- `GET /api/workspaces/:workspaceId`: returns minimal workspace metadata only
  after the server-side membership and `workspace.read` policy succeeds.
- `POST /auth/backchannel-logout`: Auth0 SDK route for verified provider logout events.
- `GET /health`: rate-limited process liveness probe.
- `GET /ready`: rate-limited PostgreSQL readiness probe.

The account UI does not collect or transmit passwords. Login and signup
connections are selected from the server-generated allowlist. Arbitrary
connection names and external redirect URLs are rejected.

## Deployment blockers

This PR adds the runtime code and schema, not an active production deployment.
Before enabling it:

1. Apply migration 004 to the private PostgreSQL database.
2. Grant the private runtime role the minimum required database privileges.
3. Create the Auth0 Regular Web Application and configure exact callbacks.
4. Store all secrets in the deployment secret manager.
5. Configure and verify email delivery, email verification, password reset,
   brute-force protection, breached-password detection and MFA policy.
6. Run end-to-end login, registration, logout, session expiry, back-channel
   logout and multi-instance persistence tests against the real tenant.
7. Deploy the private runtime behind HTTPS and keep the public archive isolated.

Account linking and workspace invitations remain separate, explicit workflows.
They are not inferred from login or matching email addresses. Existing
workspace membership is never granted to a newly registered identity. Legacy
workspace owners and members must be explicitly mapped to verified internal
user identities; do not migrate membership by email matching.
