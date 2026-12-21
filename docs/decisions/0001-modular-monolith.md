# Keep scheduling and care in the same API

Status · Superseded

Continued with a new deployment boundary in [the cloud monolith decision](0009-cloud-monolith.md).

## Context

The same appointment row determines whether a slot is occupied, a practitioner may edit the chart and an invoice should exist. Different code owners would not make these writes independent.

## Decision

Use Nest modules within one API and one PostgreSQL transaction for completion. Keep the directory layered. Use the Appointments port and domain transitions for the write path. Deploy the queue and projection worker separately only in the distributed lab. Splitting each module into a service would introduce coordination before any independent scaling need.

## Consequences

One process can serve the clinic and rollback is local. Schema changes require coordination. A slow API affects every synchronous operation. [The concurrency tests](../../test/postgres.test.ts) exercise separate API instances against the same authority.

## Revisit

Extract a capability when it has an owner, a measurable independent deployment or capacity requirement and a documented recovery protocol for every split transaction.
