# CASEFILE polyglot engines

These are isolated, non-authoritative components. JavaScript remains the production reference until parity, security, performance and deployment gates pass.

- Rust: deterministic validation and bounded compute primitives.
- Go: bounded worker protocol, cancellation and health foundations.
- Python: reproducible source-health analysis and conservative cross-source correlation candidates.
- `fixtures/record-validation.tsv`: shared golden validation cases consumed by the Rust and JavaScript test suites.

PostgreSQL and the authenticated JavaScript server remain authoritative. Engine outputs cannot verify evidence, establish attribution, change access, make legal conclusions or publish dossiers. Correlation output is an unverified review lead, never a probability or attribution finding. Missing, malformed, partial and timed-out inputs must fail closed. Preserve IDs, provenance and completeness.

These foundations are not production deployments. Promotion requires shared golden fixtures against JavaScript, representative benchmarks, memory and concurrency stress tests, security scanning, and a private deployment and rollback plan.
