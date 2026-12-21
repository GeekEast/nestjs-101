# Separate durable activity from interactive queue operations

Status · Superseded

Replaced by [the cloud monolith decision](0009-cloud-monolith.md). The transports below are historical.

## Context

An appointment can commit before a notification is visible. Matching requires an immediate answer, and a timeout can happen after SQL succeeds.

## Decision

Poll committed outbox rows. Use the local Mongo projector in the timeline lab. In the distributed lab use mandatory, confirmed RabbitMQ publication and a Mongo upsert keyed by event ID. Use NATS request/reply for interactive operations. Match with a worker-issued ticket UUID as the visit ID, then remove that exact ticket. A single database poller remains the cheaper deployment for a small clinic.

## Consequences

A broker confirmation is not a delivery receipt. Duplicate messages are expected. One atomic Mongo insert suffices only because the simulated notification is part of that document. A delayed acknowledgement can leave an already assigned head in the queue. See the [recovery runbook](../runbooks/delivery.md).

## Revisit

Before using external notifications, define provider-side deduplication, reconciliation and poison-message handling. Split responder and consumer deployments when they need independent availability or throughput.
