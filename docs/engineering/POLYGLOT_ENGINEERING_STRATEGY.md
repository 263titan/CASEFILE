# CASEFILE polyglot engineering strategy

**Status:** Accepted direction; adoption is workload-driven and incremental.

**Version review date:** 2026-12-28.

## Decision

CASEFILE will use multiple languages where each provides a measurable engineering advantage. This is not a rewrite of the existing platform and does not create multiple sources of truth.

| Language | Pinned stable version | Intended responsibility | Initial adoption state |
| --- | --- | --- | --- |
| JavaScript (Node.js) | 26.15.1 | Existing web application, Auth0 integration, workbench, archive tooling, API orchestration and shared contracts | Primary application runtime |
| Rust | 1.101.0 | CPU-intensive evidence processing, deterministic parsers, large-scale correlation and memory-sensitive workloads | Approved for measured native components; no production module yet |
| Go | 1.27.5 | Long-running collection workers, queue consumers, network orchestration and operational agents | Approved for a future collector service; existing collector remains authoritative |
| Python | 3.15.3 | Research analytics, statistical exploration, entity-resolution experiments, model evaluation and reproducible data science | Approved for offline/analyst tooling; no production authority |

The exact stable versions were checked against the official release sources on the review date. Version pins must be reviewed with security advisories and dependency compatibility before upgrades. A newer release is not adopted automatically.

## Workload placement

### Rust: deterministic compute and parsing

Candidate work:
- high-volume entity-resolution and cross-source correlation;
- streaming parsing of large structured evidence exports;
- bounded document and archive inspection;
- memory-efficient transformations over large evidence sets.

The existing JavaScript correlation engine remains the reference implementation. It is conservative, deterministic, bounded to 500 inputs, and emits only unverified human-review suggestions. The current worst-case input has 124,750 possible record pairs. Rust should be introduced only when a representative benchmark demonstrates that the current implementation cannot meet an agreed latency or memory budget at the required scale.

A Rust implementation must pass cross-language golden tests against the JavaScript reference. For every fixture, candidate IDs, source IDs, ordering, thresholds, topic overlap, date handling, provenance, and unverified assessment must match exactly. A faster engine must never silently omit a candidate or weaken a validation rule.

### Go: durable collection infrastructure

Candidate work:
- long-running workers that replace or complement scheduled CI collection when durable hosting is available;
- bounded concurrent polling of reviewed public feeds;
- queue consumption, retry scheduling, back-pressure and service health endpoints;
- deployment-side operational agents.

The current JavaScript collector remains the reference for source allowlists, HTTPS-only access, manual redirect rejection, response-size limits, robots policy, timeout/retry classification, source provenance and completeness checks. A Go worker must consume the same versioned contracts and pass the same transport and collector regression fixtures before it can replace any existing path.

Go is not a reason to increase crawl depth, bypass robots policy, relax TLS, follow untrusted redirects, or collect more data than the reviewed source policy permits.

### Python: research analytics without authority

Candidate work:
- reproducible analysis of curated, access-controlled research datasets;
- statistical evaluation of source-health trends and correlation quality;
- offline entity-resolution and anomaly-detection experiments;
- model evaluation, bias/error analysis and analyst-facing exports.

Python output is analytical assistance, not a verified finding. It cannot create workspace membership, change roles, approve evidence, establish attribution, make a legal conclusion, or publish a dossier. Inputs must be explicitly authorized and privacy-reviewed. Notebooks and generated artifacts must not contain credentials, private case material in public CI logs, or unnecessary personal data.

## Non-negotiable system boundaries

1. PostgreSQL remains the authoritative store for identity mappings, workspace membership, roles, investigations, evidence metadata, review decisions and audit events.
2. The authenticated server remains the authority for authorization. A language service receives a narrowly scoped, server-issued request context; it never trusts browser-supplied actor IDs, workspace IDs, roles or provider subjects.
3. Authentication never grants workspace membership. A new account receives no existing workspace access; a private workspace is created only through an explicit owner action, and team access requires an authorized invitation or membership grant.
4. Language services do not write directly to tenant tables. Mutations go through the established repository boundary and transactional audit contract.
5. Evidence bytes, source provenance, stable identifiers, collection completeness and validation results must be preserved across language boundaries.
6. Inter-service calls use versioned schemas, bounded payloads, explicit timeouts, authenticated service identity, request correlation IDs and safe error handling.
7. Services fail closed. A timeout or unavailable worker must not be converted into an empty successful result or silently discarded records.
8. No service is allowed to publish a dossier. Human verification, editorial approval and the explicit publication handoff remain separate.

## Adoption gates

A language is not introduced into production merely because it is fast or popular. Each native/worker component must provide:

- a concrete workload and baseline measured on representative data;
- correctness fixtures shared with the JavaScript reference implementation;
- deterministic output and stable identifiers;
- benchmarks for normal, large and worst-case datasets;
- memory ceilings and stress tests;
- concurrency, cancellation, timeout and retry tests;
- malformed-input, oversized-input and partial-failure tests;
- no-loss tests proving every accepted input is accounted for;
- dependency lockfiles, vulnerability scanning, SBOM/provenance where supported, and pinned CI toolchains;
- an operational owner, deployment/rollback plan, metrics and documented failure modes.

Performance acceptance is based on both latency and completeness. A performance improvement is rejected if it changes investigative relationships, omits records, weakens source validation, or makes provenance less precise.

## Delivery sequence

1. Keep the existing JavaScript application and collector stable; measure their actual workload.
2. Add Rust only for a demonstrated CPU/memory bottleneck, starting with an isolated prototype and parity fixtures.
3. Add Go when CASEFILE has a durable private worker runtime, queue/back-pressure requirements and operational monitoring—not merely to reimplement scheduled Actions.
4. Add Python for offline analytics over approved datasets, with reproducible environments and no authority to mutate case state.
5. Promote any prototype only after all adoption gates pass and the relevant production deployment boundary exists.

## Official version sources

- Rust 1.101.0: https://blog.rust-lang.org/2026/12/24/Rust-1.101.0/
- Go 1.27.5: https://go.dev/doc/devel/release
- Python 3.15.3: https://www.python.org/downloads/release/python-3153/

This strategy is an architecture decision, not a claim that Rust, Go or Python services are already deployed.
