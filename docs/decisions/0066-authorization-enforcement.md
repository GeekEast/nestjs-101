# Require local policy and SpiceDB for selected operations

Status · Accepted

## Context

[Offline comparison](0062-platform-authorization.md) can show that two policies agree on identical inputs. A [recoverable projection](0063-authorization-projection.md) can still lag behind a revocation. We need to observe what a real API will release while the projection is behind, restarting or unavailable.

## Decision

Use one opt-in, disposable local care API with a dedicated graph and Temporal worker. Inject a single authorization policy into the guard and clinical modules. No request header can change modes. Ordinary API startup and Preview retain the current SQL policy. [ADR 0067](0067-dev-authorization.md) extends enforcement to private Dev. Do not connect the lab to hosted credentials or a shared database.

- A Support endpoint needs a named operation, a matching staff session, the local role and any required claim. Require an explicit graph allow for the acting member and clinic. Recheck the session and role after the call. A missing relationship returns 403.
- A treating clinician needs an active assignment, a verified account link and consent to see another clinic's limited facts. Resolve the disclosure from SQL, release the locks, check SpiceDB, then reread under lock. Verify the same source, patient, account and consent revision and a current practitioner membership. A missing relationship yields an empty shared section. Only the final transaction reads and audits the shared facts.
- An unavailable or indeterminate graph returns 503 for an operation that needs its decision. Do not retry with reduced checks. The patient's own record, withdrawal of sharing and unrelated operations remain usable. A local denial takes precedence even if the graph is stale.

## Consequences

New grants may wait for projection. PostgreSQL revocations block subsequent checks independently of graph progress. Graph checks add latency and clinical reads can require a second transaction. A revocation cannot retract an already released response. Changes to staff roles and bindings still require a trusted operator. The access rules and graph schema are reviewed in Git. Keep graph writes private to the projector.

## Revisit

Before enabling a shared environment, provision isolated persistent storage, private authenticated transport, separate reader and writer access, bounded initial backfill, lag and failure alerts, and a tested recovery procedure. Evaluate the 1,000-update limit against actual graph size. Decide how to represent temporarily unavailable shared data before broadening the clinical scope.
