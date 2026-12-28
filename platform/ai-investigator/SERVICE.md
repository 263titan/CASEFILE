# Authenticated AI investigation service

This module composes the existing CASEFILE workspace-scoped intelligence repository,
AI safety gateway and evidence-grounded investigator engine into one authenticated
investigation operation.

## Trust and execution sequence

1. Accept only a trusted request context minted by the Auth0 workspace resolver.
2. Require the investigator's existing `investigation.update` permission.
3. Load the investigation snapshot using the existing workspace-scoped repository.
4. Build a bounded evidence context preserving source and evidence identifiers.
5. Submit the context to the configured model only through the safety gateway.
6. Parse structured JSON and validate every reference against the exact evidence manifest.
7. Persist the validated result and an audit event through the injected durable findings repository.
8. Return only a record marked `human-review-required`.

No browser-supplied workspace ID, actor ID, role, source record or evidence reference is
accepted as authoritative. The service does not publish findings or create verified
facts. Invalid model output and safety holds are not persisted as findings.

## Server composition requirements

The application composition root must inject:
- the existing intelligence repository;
- a configured model runtime wrapped by `createModelSafetyGateway`;
- a trusted server-side safety evaluator for input and output assessment;
- an append-only safety audit writer;
- a PostgreSQL findings repository whose transaction atomically stores the finding and
  `ai.investigation.completed` audit event.

The model runtime and evaluator are deliberately not fabricated or silently defaulted.
Without an approved runtime, trusted evaluator, and durable audit/persistence adapters,
the service cannot execute. The route must remain unavailable rather than bypass policy.

## Status

This is the orchestration layer and its contract tests. Production PostgreSQL schema,
server route wiring, analyst review UI and deployed provider configuration are separate
integration steps and must be completed before this capability is described as live.
