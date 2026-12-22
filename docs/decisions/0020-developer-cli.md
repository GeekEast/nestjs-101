# Keep the engineering directory and inspect Dev on demand

Status · Accepted

## Context

[ADR 0019](0019-local-portal.md) introduced a portal for a modular monolith with two independent releases. The guest server, database, separate package manager and manual snapshot refresh added maintenance work. A cached view could look healthy during an incomplete rollout.

## Decision

Retire the local portal. Keep its compatible catalog descriptors, ownership checks and generated diagrams. Declare process roles on the owning application. The [CLI](../runbooks/developer.md) reads the cluster on demand, reports health and compares both running releases against a single GitHub main commit. Keep operations read-only. Filter logs before presenting them.

Export the complete Cloud contract from Nest preview. Use the committed result in the catalog and generate client types for the Web workspace. Check both artifacts and compile consumer examples before using the PR base for compatibility checks. This preserves independent image builds.

## Consequences

No local service, credential forwarding or scheduled maintenance is required for the directory. Live checks need developer credentials. People use GitHub and Markdown for browsing. Generated changes add review volume. The schema provides a compatibility baseline only for documented behavior.

## Revisit

Reconsider a shared interface when several teams need cross-service discovery or centralized self-service actions. Review access control and ownership before adding any write path.
