# Collect Dev portal release evidence outside admission

Status · Superseded

## Context

[ADR 0076](0076-dev-blue-green.md) separates a chosen pin from serving traffic. GitHub knows the build, candidate and merge. The controllers know whether analysis passed and which pods served the release. A laptop cannot reliably observe every change.

## Decision

Use GitHub Actions job and step clocks, immutable Git records, Argo CD, Argo Rollouts and Kubernetes status. One separately operated [collector](../../scripts/platform/release-collector.mjs) correlates them. Store one row per selected merge SHA. Keep the GitHub run ID and attempt, source and pin PRs, portal, candidate commit, image digest, phase durations and verified selector. Track failed attempts separately from releases. A missing observation stays unknown.

Use the public repository without GitHub credentials. Read only the Dev portal applications, Rollouts and active Services by name. The service account also needs namespace-wide list access to pods and analysis runs. Request only matching labels. Persist allowlisted facts in one bounded ConfigMap with optimistic concurrency. Never store raw responses, PR text, workload specifications, credentials or clinical data. Give this account no permission to change admission, images or traffic. Never make publishing depend on a telemetry write.

Keep DevLake, its PostgreSQL database and Grafana local. The [operator replay](../runbooks/release-rehearsal.md#ef-05d--continuous-dev-portal-history) independently checks the Git relationships before importing a snapshot. DevLake owns PR and deployment reporting. The custom join only exists because a successful workflow or a healthy application alone cannot identify the running image.

## Consequences

History survives collector replacements. Removing the namespace removes history. This is bounded engineering telemetry, unsuitable for an audit trail. A prolonged outage, a changed workflow shape or GitHub rate limiting can leave explicit evidence gaps. The observer cannot reconstruct previous live selectors once replaced. Retain the read-only release check for operational decisions.

## Revisit

Move to a durable analytics store if retention, public API quotas or the need for live shared dashboards exceed this Dev trial. Revisit the source before making the repository private. API migrations, Preview workloads and production incidents have different evidence and stay outside these portal metrics.

See [ADR 0078](0078-shared-release-history.md) for persistent Dev reporting.
