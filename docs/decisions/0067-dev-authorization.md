# Stage SpiceDB enforcement in private Dev

Status · Accepted

## Context

A new membership, assignment or consent change can commit while an API request waits for the graph. A stale allow must never restore access. A new datastore is empty and cannot safely answer decisions on its first boot. The [local enforcement exercise](0066-authorization-enforcement.md) establishes the request contract.

## Decision

Extend that contract to the private Dev API in two stages. First project SQL facts with a dedicated Temporal worker and compare the graph generation with the durable checkpoint. Then enable the reader on API replicas. Keep SQL authoritative, check the caller again after the decision and preserve the ordinary local and Preview profiles. No shadow requests, public listener or permission editor on the graph.

- Run a single SpiceDB replica against a separate database on the existing private RDS instance. Only the graph owns that database. The projection login can read the required application columns, acknowledge receipts and advance the checkpoint. Migrations install triggers and permissions atomically.
- Keep the raw gateway and schema installation on loopback. A private service terminates mutual TLS. The API certificate can check a permission. The projector certificate can read and write relationships. Neither can replace the schema. Keep authentication material out of chart values, Terraform state and workflow history.
- Use the [outbox and generation protocol](0063-authorization-projection.md) with a dedicated queue. Dev only needs memberships, sharing links and in-progress encounters. Do not send chart contents or identity-provider profiles. Keep the API and worker on the same release digest.

## Consequences

A single graph replica trades availability for a small footprint. Failure blocks selected requests. A stalled worker delays new grants and its readiness expires. SQL still enforces revocations and patients can withdraw sharing. Outgrowing a single atomic graph replacement requires a different projection strategy.

## Revisit

Review capacity, certificate rotation and availability before expanding the decision surface. Follow the [cutover and recovery procedure](../runbooks/authorization.md#private-dev).
