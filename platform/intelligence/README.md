# Continuous public cyber intelligence intake

CASEFILE's public-source collector periodically gathers new items from a reviewed set of government
advisories, national cyber-security agencies, and established security reporting outlets. The
scheduled GitHub Actions workflow runs every 30 minutes and can also be started manually.

## What it collects

The initial source set includes CISA cybersecurity advisories, UK NCSC reports, Australian Cyber
Security Centre alerts, BleepingComputer, Krebs on Security, The Record, and Sophos News. Source
definitions, publisher, jurisdiction, authority class, feed URL, and topic tags are maintained in
sources.mjs.

The collector supports RSS/Atom and JSON catalogues. Feed entries are deduplicated by normalized
URL, including removal of common tracking parameters. They retain publisher, source URL, collection
timestamp, valid publication timestamps, and provenance.

### CISA Known Exploited Vulnerabilities catalogue

The CISA KEV source is fetched from the registered CISA catalogue endpoint during each scheduled
collection. A successful response must include the catalogue title, version, release timestamp,
declared record count, and a complete vulnerabilities array whose length exactly matches the
declared count. The parser fails the source rather than silently truncating, skipping malformed CVE
records, or accepting duplicate CVE identifiers.

Each normalized KEV item retains a structured `vulnerability` object: CVE identifier, vendor,
product, vulnerability name, date added, description, required action, due date,
known-ransomware-campaign-use classification, notes, CWE identifiers, and the optional CASEFILE
forensic-triage field when the source supplies it. Catalogue version and release timestamp are
retained in item provenance; the source health record retains the catalogue-level metadata and
reconciled record counts.

`kev-diff.mjs` compares two complete successful snapshots and deterministically reports added,
updated, and removed CVE records, including the fields changed on updates. A removal means only that
a record is absent from the newer catalogue; it must never be interpreted as evidence that a
vulnerability has been fixed or is no longer exploited.

The diff module is a deterministic comparison primitive. The scheduled workflow currently does not
persist a private cross-run baseline or publish a durable change history. That requires a durable,
access-controlled snapshot repository and transactional audit integration; short-lived workflow
artifacts are not a historical database.

For RSS/Atom feeds, invalid publication dates are represented as unknown and unusable feed entries
are skipped. CISA KEV is stricter: any malformed vulnerability record fails that source rather than
silently dropping a CVE. Article metadata enrichment is limited to configured source hosts, applies
robots.txt rules, and does not follow links from article pages.

Source definitions and options are validated before network access. Fetches have explicit timeouts
and streamed byte limits; redirects and IP-literal destinations are rejected. The parser bounds
records per source and metadata fetches per run.

## Safety and research integrity

- Only HTTPS endpoints on the curated host allowlist are fetched.
- Redirects are rejected rather than followed.
- No arbitrary URL input, search-engine scraping, dark-web access, account login, credential
collection, port scanning, exploit testing, malware execution, or form submission is performed.
- Response size, request duration, and article-enrichment count are bounded.
- Article enrichment is limited to one page (depth 1) per feed item and only runs when the source is configured for it.
- Robots.txt disallow rules are respected; if the robots policy cannot be read, article enrichment fails closed.
- Items are leads, not findings. News language and keyword tags are not proof of criminal conduct.
- A source's authority class describes the publisher, not the truth of every statement it publishes.
- The collector does not create investigation, claim, evidence, entity, or publication records and
does not automatically publish content.
- Each successful collection run attaches the validated source snapshot and matching pending
review queue as a seven-day GitHub Actions artifact named `casefile-review-bundle-<run-id>`.
The artifact is available from that workflow run to users with the repository permissions
required by GitHub Actions. It contains public-source metadata and review state, not private
analyst decisions. It is a temporary review handoff—not a permanent database, confidential
case store, or substitute for workspace authorization and durable audit storage.

## Output contract

The JSON snapshot contains schemaVersion and generatedAt, a run summary, per-source status and
health telemetry (HTTP status, request duration, and response size), an items array, bounded
correlation analysis metadata, and review suggestions. Each item retains a stable source-scoped ID,
title, URL, publisher, jurisdiction, publication time, summary, topic tags, assessment, and
provenance.

Before an artifact is written, snapshot.mjs validates source and item identifiers, cross-record
references, URL safety, timestamps, assessment vocabulary, per-source counts, health telemetry,
failure records, correlation review boundaries, and summary counters.

The validator rejects embedded article bodies and inconsistent provenance. This is a structural
integrity check, not a verification of the underlying reporting.

Cross-source correlation is deliberately conservative and deterministic. It proposes review
candidates only when records from different sources share multiple meaningful title terms, a topic
tag, and compatible publication dates.

Similarity scores are retrieval aids, not probabilities. Every candidate remains unverified,
explicitly requires human review, and never establishes actor identity or attribution. At most 500
of the newest collected records are considered per run; omitted records remain in the collection
snapshot.

Public reporting leads are labelled unverified. A catalogue entry may be labelled documented to
describe the catalogue's published record, not a claim of criminal guilt. Optional crawl metadata
records whether article enrichment succeeded or was skipped.

No scraped article body is stored. The collector stores only metadata and feed summaries.

## Analyst review boundary

review.mjs builds a deterministic, in-memory queue from a validated collection snapshot. Analysts
can accept an item as a lead, dismiss it with a rationale, or mark it as a duplicate of another item
in the same queue. Each terminal decision records the analyst identifier, decision, rationale, and
timestamp.

Accepted lead proposals preserve the original source item ID and provenance. A proposal is always
labelled unverified, including when its underlying catalogue record is documented. Accepting a lead
does not create a case record, prove a crime, establish attribution, or publish anything.

The module is a pure transition boundary, not durable storage or authorization. A production
integration must call it only after server-side authentication and workspace authorization, then
persist decisions through a tenant-scoped repository and append-only audit service. Client-provided
analyst IDs must never be trusted.

## Source health history

source-health.mjs converts validated collection snapshots into timestamped per-source health
observations. It supports ordered run appends, a bounded rolling window of 500 observations per
source, and summaries including successful/failed run counts, observed success rate, consecutive
failures, last successful observation, and average successful response duration.

Persisted histories are validated for observation integrity, chronological ordering, and the
per-source retention bound before use. These measurements describe collector availability and
transport performance only. They do not rate publisher credibility, validate reporting, or establish
the accuracy of an intelligence item.
A failed collection is represented without inventing an HTTP status or response size.

The history functions are deterministic and vendor-neutral. They do not persist data themselves. A
production service must store the returned history in a private, tenant-scoped repository with
atomic revision checks and append-only audit events. The current scheduled workflow still emits
short-lived collection artifacts; it does not yet maintain cross-run durable health history.

## Private intelligence persistence boundary

repository.mjs adds a provider-neutral server repository boundary for loading an
investigation-scoped intelligence inbox and recording analyst review decisions. It requires a
trusted request context created by the server request-context resolver; browser-provided actor IDs,
roles, and workspace IDs are not accepted as authority.

Every adapter call receives both workspace and investigation identifiers. The adapter must enforce
both in database predicates and row-level security. Review writes use an expected revision and
require the adapter to atomically compare-and-swap the review queue and append the supplied audit
event in one transaction. A stale revision fails closed rather than overwriting another analyst's
work.

The adapter contract deliberately does not implement a database, session provider, encryption, or
audit store. Production adapters must additionally enforce private storage policies, encryption at
rest, retention rules, operational monitoring, and transactional audit guarantees. The in-memory
tests demonstrate the boundary contract only; they are not evidence of production persistence.


### PostgreSQL review persistence adapter

`platform/data/postgres-intelligence-adapter.mjs` implements the existing repository adapter contract
for PostgreSQL. Migration `002_intelligence_review.sql` creates a private workspace/investigation
record with forced row-level security, active-membership reads, reviewer/owner/administrator writes,
and a database revision guard. The adapter sets the verified actor in transaction-local
`casefile.actor_id`, scopes every query by workspace and investigation, and commits the queue
compare-and-swap and append-only audit insert in one transaction. Audit failure rolls back the review
mutation; stale revisions fail closed.

This adapter is a storage implementation, not a deployed service. A production deployment still
needs a trusted server route/session resolver, a controlled inbox initialization/collection-ingest
path, configured private PostgreSQL credentials and migrations, and operational verification against
a real PostgreSQL instance. GitHub Actions review artifacts remain temporary handoffs and are not
silently treated as the durable inbox.

## Durable collection ingestion and decision continuity

The private repository now exposes an `ingest` operation that requires a trusted server request
context authorized for the dedicated `intelligence.ingest` action. The reviewer, owner, or
administrator membership must be loaded by the server; browser-provided actor, role, and workspace
fields are never accepted as authority. The PostgreSQL adapter also scopes every operation by
workspace and investigation and sets the verified actor in transaction-local database context.

Migration `003_intelligence_collection_history.sql` adds two append-only stores:

- `casefile_intelligence_collection_runs` records each validated snapshot, its SHA-256 digest,
  and the review queue as reconciled at ingestion time. A transaction-scoped advisory lock
  serializes first-time creation and concurrent collection runs. Re-ingesting the exact snapshot
  is idempotent and cannot rewind a newer inbox.
- `casefile_intelligence_review_decisions` stores immutable terminal decisions against a
  fingerprint of the substantive source item. This lets decisions survive temporary feed
  disappearance and later reappearance without transferring a decision to materially changed
  content.

Collection timestamps, crawl telemetry, and catalogue-wide version/release metadata are excluded
from the item fingerprint. Titles, URLs, summaries, tags, assessment, publisher provenance, and
the structured vulnerability record remain part of the fingerprint, so a changed CVE record is
reviewed again without needlessly resetting every unchanged record when the catalogue version advances. If substantive source content changes under the same item ID, the new queue entry
returns to pending. Duplicate decisions are restored only while their target remains unchanged and
present. Review decisions and collection history are committed with the current inbox revision and
audit event in the same database transaction; any failure rolls the whole operation back.

The immutable history tables reject row updates, deletes, and truncation. Workspace row-level
security protects reads and inserts. These migrations have been added to the repository but have
not been applied to a production database. The ingestion operation is an integration boundary, not
a live scheduled collector connection: a deployment still needs a trusted service session,
membership provisioning, private PostgreSQL credentials, migration execution, and operational
verification. No automatic retention or disposal policy is configured; production operators must
define and approve lawful retention, archival, and deletion procedures before storing any
personal or sensitive investigative data. The static GitHub Pages publication must never host
this private service.

## Obsidian Record intelligence inbox projection

`inbox.mjs` composes a validated collection snapshot, analyst review queue, correlation suggestions,
and optional source-health history into a read-only workbench view model.

It exposes queue counts, source status, item provenance, review decisions, lead proposals, and the
correlation candidates associated with each item.

Query helpers filter the projection by text, review status, source, or topic without mutating records.

The inbox projection is not an authorization layer and does not persist data. A private server route
must authenticate the analyst, authorize workspace membership, and scope repository reads to that
workspace before composing the view.

Client-side filters are convenience features, never access controls. The model preserves unverified
assessments and does not turn correlation candidates into attribution claims.

Requires the Node.js version pinned in the repository's .nvmrc.

    node --test platform/intelligence/*.test.mjs
    node platform/intelligence/collect.mjs --out=./casefile-intelligence-review.json

The collector has no third-party runtime dependencies. Treat output as untrusted external content:
escape it in user interfaces, validate URLs again before opening them, and never render source HTML.

## Intelligence-to-dossier handoff

`dossier.mjs` compiles analyst-accepted public-source leads into deterministic, unpublished archive
dossier drafts. Each draft carries the original source URL, feed provenance, publisher,
collection/publication dates, an evidence record, a narrowly worded source-publication claim, a
chronology entry, and explicit source-to-evidence-to-claim relationships.

The handoff is deliberately review-gated:

1. Public collection creates unverified source items.
2. An analyst may accept an item as a lead with a recorded rationale.
3. The compiler creates a `Researching` dossier with `published: null`, `review.status: in-review`,
and no publication authorization.
4. Investigators add corroborating and contradictory sources, evidence, claims, entities,
chronology, and relationship records.
5. A separate human editorial review and the archive's strict publication validator must approve a
dossier before it can enter the public site.

A lead acceptance is not a finding that the reported activity occurred. The compiler never upgrades
an allegation to verified, never identifies a suspect from a keyword match, and never sets a dossier
to `Approved` or `Published`. Pending, dismissed, and duplicate items are not compiled. Drafts must
remain in private storage; do not commit unreviewed intelligence dossiers to this public repository.

### Generating private dossier drafts

The scheduled collector now writes both the validated source snapshot and a pending analyst-review
queue into the short-lived workflow artifact. The queue is a starting point for review; it is not a
durable inbox.

After an authorized analyst has made and persisted an `accept-as-lead` decision in a trusted review
system, the queue can be compiled into private staging:

    node platform/intelligence/compile-dossiers.mjs \
      --in=/secure/input/review-queue.json \
      --out=/secure/private/casefile-dossier-drafts

The command refuses to write drafts under `archive/`, creates restrictive
directory/file permissions where supported, and never edits public archive
content. Pending, dismissed, and duplicate items produce no dossier.

The current workflow does not provide a secure persistent analyst review
service or carry decisions between scheduled runs. That requires a production
private storage adapter and authenticated workbench integration.
