# Reconcile local authorization relationships from committed SQL state

Status · Accepted

[ADR 0066](0066-authorization-enforcement.md) uses this projection to narrow access in a disposable local API. Its writer and recovery protocol are unchanged.

## Context

[ADR 0062](0062-platform-authorization.md) demonstrated that a fully consistent graph read may still allow a revoked grant until the graph receives the change. Appointment publication already uses a PostgreSQL outbox. Membership changes, patient links and consent writes can happen without an appointment event. Independently retried activities may overlap after a timeout.

## Decision

Keep access decisions in the API. Verify the member, clinic and role for password-lab bearer tokens on each use. Browser sessions keep their existing database and issuer binding checks. The graph subject is one clinic member. Hosted credentials, account identifiers, chart fields and raw events stay outside the graph. The local graph has no role in HTTP admission.

Opt a disposable local database into a dedicated TypeORM migration. Insert one invalidation per transaction from appointment outbox inserts, membership changes and record link or sharing changes. Use transaction IDs only as opaque receipt keys. An initial invalidation covers existing rows. Keep the notification and timeline destinations independent.

A dedicated [Temporal workflow](../../apps/api/src/access/projection/workflow.ts) polls for reconciliation. Only its Activity touches either datastore. Rotate workflow history periodically and retry transient errors. Pass no clinical content or relationship data through Temporal.

1. Read the graph generation **before** taking a repeatable-read SQL snapshot. Skip unchanged generations with no pending work.
2. Derive the desired graph from current rows. Finish the SQL transaction before calling SpiceDB. Read the four owned resource types and calculate additions and removals.
3. Require the old generation in the same atomic graph write as the differences and a fresh generation, including on an empty diff. The first write requires an absent marker. Late writers must refresh their snapshot.
4. Advance the SQL checkpoint conditionally and remove only the captured outbox IDs in that transaction. A mismatch or lost reply leaves recoverable work. A subsequent pass also compares generations when no receipts remain.

## Consequences

A worker can crash after either commit. Recomputing from current facts avoids reapplying obsolete grants. With the worker offline the API still enforces current membership, assignment and sharing. A password-lab bearer request now costs one additional indexed lookup. Revocation applies to subsequent checks and does not retract a response already sent.

Full comparison is linear in this small lab. The isolated graph has a single writer protocol and a hard limit of 1,000 changes including markers per write. Exceeding it fails the pass without partial publication. A matching generation indicates delivery progress only. The [rebuild exercise](../runbooks/authorization.md#recovery) also detects and repairs out-of-band tuple edits that preserve the marker.

## Revisit

Revisit partitioning and bounded rebuilds before approaching the write limit or sharing a datastore. Require a separate deployment and enforcement decision before using graph answers on requests. The local safety model and recovery tests provide no production latency or availability guarantee.
