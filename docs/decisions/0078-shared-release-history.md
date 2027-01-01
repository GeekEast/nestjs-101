# Persist Dev portal release history for private Grafana

Status · Superseded

## Context

This supersedes [ADR 0077](0077-release-history.md). The bounded collector covers brief outages, but local snapshots require a running workstation and cannot keep a shared dashboard current.

[ADR 0076](0076-dev-blue-green.md) separates a chosen pin from serving traffic. GitHub knows the build, candidate and merge. The controllers know whether analysis passed and which pods served the release. A laptop cannot reliably observe every change.

## Decision

Use GitHub Actions job and step clocks, immutable Git records, Argo CD, Argo Rollouts and Kubernetes status. One separately operated [collector](../../scripts/platform/release-collector.mjs) correlates them. Store one row per selected merge SHA. Keep the GitHub run ID and attempt, source and pin PRs, portal, candidate commit, image digest, phase durations and verified selector. Track failed attempts separately from releases. A missing observation stays unknown.

Use the public repository without GitHub credentials. Read only the Dev portal applications, Rollouts and active Services by name. The service account also needs namespace-wide list access to pods and analysis runs. Request only matching labels. Persist allowlisted facts in one bounded ConfigMap with optimistic concurrency. Never store raw responses, PR text, workload specifications, credentials or clinical data. Give this account no permission to change admission, images or traffic. Never make publishing depend on a telemetry write.

Keep the [operator replay](../runbooks/release-rehearsal.md#ef-05d--continuous-dev-portal-history) for independent Git checks. Run [shared reporting](../runbooks/release-rehearsal.md#ef-05e--shared-release-trace) in Dev with a dedicated PostgreSQL database on existing RDS. A separate [reporter](../../scripts/platform/devlake-sync.mjs) reads the bounded history. It verifies public PR identities, posts stable records to the co-located DevLake webhook and commits phase timings only after reading back the joined result. The join connects the running image to its exact source and promotion. Grafana can read just this view. Avoid another public callback, GitHub credential or Grafana instance.

## Consequences

The ConfigMap survives collector replacement. Removing its namespace removes unsent observations. Imported rows survive pod and namespace replacement while the database is retained. This is engineering telemetry, unsuitable for an audit trail. Outages beyond the buffer, changed workflows or GitHub rate limiting can leave evidence gaps. The observer cannot reconstruct previous live selectors once replaced. Retain the read-only release check for operational decisions. Limit database connections and pause reporting first under resource pressure.

## Revisit

Review database growth and set retention before expanding beyond Dev. Revisit the source before making the repository private. API migrations, Preview workloads and production incidents have different evidence and stay outside these portal metrics.

See [ADR 0079](0079-component-release-evidence.md) for API verification, component metrics and bounded retention.
