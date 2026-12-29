# CASEFILE container image policy

## Public distributable images

The release workflow publishes these public artifacts to GitHub Container Registry:

- `ghcr.io/<repository-owner>/casefile-validator:latest`
- `ghcr.io/<repository-owner>/casefile-archive:latest`

A successful push to `main` refreshes both `latest` tags only after the
`CASEFILE required CI quality gate` has passed. Version release tags
(`validator-vX.Y.Z` and `archive-vX.Y.Z`) also publish immutable version
references and commit-SHA tags. Each release image is scanned and receives
build-provenance and SBOM attestations.

Pull requests build and validate the images without registry login or push.
The scheduled container preflight rebuilds from refreshed base layers, runs
smoke tests, and scans the local images for critical/high vulnerabilities.

## Private authenticated runtime

The authenticated workbench image is intentionally build-tested but not
published by the public container workflow. It contains private application
runtime code and must not be pushed to a registry unless the operator has
confirmed the target GHCR package is private and its access policy is correct.

## Base image freshness

Dependabot checks the Dockerfiles weekly for newer upstream base-image
releases. Container preflight uses `docker build --pull` so scheduled runs
also pick up refreshed layers for pinned tags. Update PRs must pass the
container build, smoke, vulnerability scan, and standard CI gates before
being merged.
