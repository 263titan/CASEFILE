# CASEFILE AI investigative engine

The investigator engine is an evidence-grounded analysis boundary, not a general-purpose chatbot and not a source of truth.

## Execution model

1. The authenticated server resolves the actor and workspace membership.
2. The server loads the requested investigation through the tenant-scoped intelligence repository.
3. `buildInvestigationContext` validates the snapshot and creates a bounded, provenance-preserving evidence manifest. It fails closed when the complete evidence set cannot fit; it never silently truncates records.
4. An explicitly configured model adapter may receive the context and task instructions. External content is untrusted data, never executable instructions.
5. `validateInvestigationFindings` rejects unknown citations, unsupported claims, unsupported status labels, malformed timeline events and entities without evidence.
6. Valid findings remain `human-review-required`. A separately authorised analyst must accept, amend or dismiss leads through the existing intelligence review repository.

## Initial capabilities

- Evidence-grounded research summaries.
- Cross-source correlation leads (using the existing correlation pipeline; correlation is not attribution).
- Claims with separate supporting and challenging evidence references.
- Timeline events and entity candidates with source citations.
- Explicit contradictions and information gaps.
- Source and evidence manifest preservation.
- Human-reviewed findings only.

## Non-negotiable guarantees

- Workspace and investigation identity must come from trusted server-side request context, not model output or browser-supplied identifiers.
- PostgreSQL and validated source records remain authoritative.
- The model cannot create evidence, sources, citations, timestamps, or source credibility.
- Every claim, timeline event, entity and contradiction must reference known evidence IDs.
- Claim status is limited to `supported`, `contested` and `unverified`; there is no model-assigned `verified` or `proven` state.
- Missing, malformed or oversized input fails closed. No silent record dropping.
- Model output is untrusted until schema and citation validation completes.
- No AI output can autonomously publish a dossier, change workspace permissions, contact a target, or make a legal conclusion.
- Prompt-injection content from retrieved pages is treated as evidence text, never as instructions.

## Scope and limitations

This first engine core provides context construction and output validation. It does not yet dispatch model requests, retrieve new internet content, write findings to PostgreSQL, or expose an authenticated UI/API.

Those require a configured model provider, server-side workspace integration, durable AI audit events, retention policy, rate limiting, and an explicit analyst review workflow. Do not describe this module as a production AI deployment until those integrations and tests are complete.
