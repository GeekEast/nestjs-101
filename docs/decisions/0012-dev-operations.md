# Separate disposable previews from Dev operations

Status · Accepted

[ADR 0026](0026-selective-checks.md) limits the kind rehearsal to relevant changes. [ADR 0051](0051-parallel-preflight.md) defines how the parallel checks report their result.

## Context

The [release boundary](0011-dev-delivery.md) protects one shared synthetic clinic deployment. A public pull request can change application code, scripts and charts. Giving it access to the Dev network, database, secrets or queues would invalidate that boundary.

## Decision

Run a complete preview on a fresh hosted runner with kind, temporary PostgreSQL and an SQS emulator. Keep a summary and discard the cluster. Use the same chart and booking probe locally with an interactive loopback endpoint. Pay the CI time on every PR to avoid a second set of path rules.

Keep the application promotion record unchanged. A separate [Argo application](../../infra/environments/dev/operations.yaml) follows reviewed main for telemetry and secret references. An operator installs the controller and approves its read-only Pod Identity separately from workload delivery. Only the controller needs access to five named Secrets Manager entries. Git contains references. Terraform manages empty containers and access. Stage new Kubernetes targets alongside the originals and verify parity before cutting over all four roles.

## Consequences

Cluster-local Grafana, Prometheus and Tempo share the existing dashboard and image pins. This makes queue delays diagnosable without an internet-facing endpoint. Pod replacement loses samples. Node pressure and secret storage can incur costs. Treat namespace access and authority to merge operations manifests as privileged. A namespace writer can mount a Secret. The scoped controller can read all five entries. These controls do not provide hostile tenant isolation.

## Revisit

[ADR 0014](0014-private-previews.md) adds optional private review for trusted owner branches. The runner check still applies to every PR.

Consider persistent telemetry when investigations need history across restarts. Revisit preview hosting only if reviewers need shared access. Follow the [cutover and rollback procedure](../runbooks/operations.md).
