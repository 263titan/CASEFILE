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

**The authenticated account, workspace shell and investigation register are connected to durable private APIs.**

Investigation rows and counts are fetched from the currently authorized workspace. Creating
an investigation writes a draft through the private API and PostgreSQL adapter, with
server-generated identity, actor attribution, revision and audit event.

The Intelligence inbox reads persisted collection snapshots and analyst decisions through
the authenticated workspace API. It never mixes fictional fixtures into the operational
view. An investigation without an ingested snapshot displays an explicit empty state. The
scheduled collector's artifact still requires a trusted server-side ingestion handoff.

The intelligence inbox exposes persisted source provenance, source health, review status,
and accountable accept/dismiss/duplicate decisions. Collection artifact ingestion into
the selected workspace remains the next operational milestone, followed by evidence and
claim management. Records are fetched for the authorized workspace; no dossier IDs or
investigation contents are hardcoded into the production UI.

## Security boundary

The public Astro archive and private workbench runtime are separate applications. Private data, identities, invitations, evidence and audit records must never be included in the GitHub Pages build or its search index. Only an explicitly approved and validated publication handoff may enter the public archive.

## Visual caseboard

The authenticated workbench includes an interactive canvas for arranging research
questions, evidence references, entities, uncertainties and next actions. Cards can
be moved, linked and selected through the accessible card index. This first delivery
is session-only: the interface explicitly warns that it is not yet persisted and
must not be treated as the authoritative evidence record. Durable caseboard storage,
workspace collaboration and audit events are a separate backend milestone.
