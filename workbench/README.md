# CASEFILE — Obsidian Record

The workbench is now served by the private CASEFILE identity runtime. It is no longer intended to be the production application on GitHub Pages.

## Run the visual shell locally

For design-only inspection, serve this directory with a static file server or open `index.html`. The static preview has no authentication and contains clearly labelled illustrative records. Never enter real investigative material into a static preview.

Run interface tests:

```sh
npm test
```

## Private authenticated runtime

The production entry point is `platform/auth/server.mjs`. Its Express server serves the workbench shell and the account interface from one HTTPS origin, so the Auth0 HttpOnly session cookie and private APIs share the same origin.

Build the container from the repository root:

```sh
docker build -f platform/auth/Dockerfile -t casefile-private-workbench .
```

Run it only after configuring the private Auth0 application, PostgreSQL database, migrations and secret manager. The required environment variables and minimum database grants are documented in `platform/auth/README.md`. The container exposes port 3000 and provides `/health` and `/ready` probes.

## Real access flow

1. Unauthenticated requests to the workbench redirect to `/account`.
2. Auth0 verifies the selected provider identity.
3. CASEFILE resolves the provider subject to its internal user ID.
4. The server lists only active workspace memberships for that internal user.
5. A requested workspace is independently authorized before the workbench HTML is served.
6. The browser fetches minimal session and workspace metadata from same-origin, no-store APIs.
7. A user without a membership must create a private workspace or accept an authorized invitation.

The browser never supplies a trusted user ID or role. A workspace ID in the URL is only a selector; it is not proof of access.

## Current product boundary

**The authenticated account and workspace shell are connected to the private server API. Investigation records are not yet connected to durable private dossier APIs.**

The overview cards, dossier rows and Intelligence inbox examples remain illustrative UI fixtures. They must not be treated as evidence, actual case records, collector output or analyst decisions. Creating an investigation is still a preview action and does not persist a record.

The next product milestone is durable, workspace-scoped investigation creation and retrieval, followed by source/evidence ingestion and review actions. All records must be fetched from the server for the currently authorized workspace; no dossier IDs or investigation contents may be hardcoded into the production UI.

## Security boundary

The public Astro archive and private workbench runtime are separate applications. Private data, identities, invitations, evidence and audit records must never be included in the GitHub Pages build or its search index. Only an explicitly approved and validated publication handoff may enter the public archive.
