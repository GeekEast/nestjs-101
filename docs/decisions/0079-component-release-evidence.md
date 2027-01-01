# Verify component releases and bound Dev reporting

Status · Accepted

## Context

This supersedes [ADR 0078](0078-shared-release-history.md). A portal switches traffic after analysis. The API runs a migration and updates several workloads in parallel. Argo CD can finish its operation before the last workload becomes available. A missing observation, a rejected change and a service incident have different meanings.

## Decision

Keep the [collector](../../scripts/platform/release-collector.mjs) and [reporter](../../scripts/platform/devlake-sync.mjs) independent of admission. Keep one selected merge per component and pin. Join public main workflow evidence to the exact source, promotion, image and controller clocks. Recheck the active selector, owned analysis and serving pods for each portal. For the API, verify the matching migration Job, Argo operation and running digests of the API, Worker, Relay and optional projection. Use the latest of successful sync and workload availability. Preserve unknown outcomes.

Extend read access only to the named API application, migration and Deployments. Retain the existing pod and analysis list access, label filters, bounded ConfigMap and optimistic writes. Store only release identities, timings and status. Exclude clinical data, user content, full manifests and credentials. Do not add GitHub credentials or a public webhook.

Keep DevLake, its private webhook, dedicated PostgreSQL database and separate read-only Grafana role. Grant the reporter a fixed, bounded retention operation for this project's Dev history. Retain 90 days by pin selection. Preserve PRs still referenced by another selection. Keep the [metrics](../runbooks/release-rehearsal.md#ef-05g--engineering-metrics) private and visible alongside collection freshness.

## Consequences

Each verified pin contributes one deployment. Report lead time from source merge. Count failed migration or pre-promotion analysis separately, including retries on a recovered pin. Recovery ends at the first subsequent verified health for that component. No incident, customer impact or outage duration follows from that observation alone.

Controller status is sampled. A short failure can go unseen, and an old version without evidence may never be verified. Database retention cannot recover observations lost before import. Use the operational release check when making deployment decisions.

## Revisit

Revisit the read budget when publication frequency increases or repository access changes. Review database growth before extending retention. Require an independent incident source and explicit deployment correlation before measuring production change failure or restoration time.
