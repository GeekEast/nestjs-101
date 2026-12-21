# Keep one release and move waiting-room matching into SQL

Status · Accepted

## Context

This replaces [the original deployment boundary](0001-modular-monolith.md) and [the two-transport experiment](0005-delivery.md). Scheduling and the waiting room have one owner and the same availability requirement. A remote match adds a failure window between booking and removing a ticket. Activity can lag during a delivery outage.

## Decision

Keep care, billing, directory, scheduling and waiting in one Nest application. Consume the exact waiting ticket inside the booking transaction. Store session digests in the shared database. Build one image with API, relay, worker and migration entry points. Promote one immutable revision with Argo CD. Use one PostgreSQL database and SQS Standard with a dead-letter queue for the cloud exercise. Publish fact IDs only. Build the local timeline in PostgreSQL. One statement records a batch of inbox receipts and marks its outbox rows sent. Both timelines join receipts with the original facts.

## Consequences

A deployment needs no internal RPC, service discovery or mesh. Roles scale independently but must agree on schema and release compatibility. The SQL inbox and facts share availability. This avoids a second database and a cross-store write window. The query competes with bookings for database capacity. A direct SQL poller would cost less for a tiny clinic. SQS buys a measurable backlog, visibility timeout and redrive practice, at the cost of duplicate delivery, extra latency and retention limits. EKS is an explicit learning cost.

The retired distributed profile has no rolling migration. Use a new sandbox database for cloud. Preserve old volumes until any outstanding work is reconciled. Historical decisions remain available for comparison.

## Revisit

Extract a service only when independent ownership, availability or throughput justifies a separate contract and a tested recovery procedure. See [the deployment lab](../cloud.md).
