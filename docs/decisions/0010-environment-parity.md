# Preserve environment parity across Dev and Prod

Status · Accepted

## Context

[One release](0009-cloud-monolith.md) lets a Dev rehearsal exercise the same workloads that will run in Prod. Substituting a NAT instance, a self-managed database or a different queue in Dev would leave routing, credentials and failure handling untested. Running full production capacity for a short experiment is expensive.

## Decision

Both [Dev](../../infra/environments/dev/main.tf) and [Prod](../../infra/environments/prod/main.tf) call the same [platform module](../../infra/modules/platform/main.tf). It composes network, EKS Auto Mode, RDS PostgreSQL, SQS with a DLQ and Pod Identity, and immutable ECR with GitHub OIDC. Keep the same private data path, encryption, least-privilege roles, migration order and digest-pinned image across process roles. Promote through the same chart and Argo CD workflow. Only Dev has a release path today.

| Dimension | Dev (disposable sandbox) | Prod (design target) |
|---|---|---|
| Private subnets | Two zones | Three zones |
| Managed NAT gateways | One shared | One per zone, local routing |
| RDS | Single-AZ, micro, 20 GiB | Multi-AZ, medium, 100 GiB |
| Recovery | One day of backups, disposable on teardown | Seven days, deletion protection and final snapshot |
| API / relay / worker replicas | [2 / 1 / 1](../../infra/chart/values.yaml) | [3 / 2 / 2](../../infra/environments/prod/values.yaml) |

Capacity and redundancy are sizing decisions. The disposable database policy is an explicit exception for synthetic data. Reassess recovery objectives and size before any Prod rollout. The local emulator and kind cluster are test fixtures outside this agreement.

Use a separate AWS project, bucket, credentials and state per environment. Keep bootstrap separate. Retain the Dev sandbox names, output contract and state key. Prod uses independent inputs and a different state key. Only run mocked plans for Prod until its target and deployment controls have been reviewed.

Keep one Terraform dependency graph and one platform state per environment. [Terragrunt includes](https://docs.terragrunt.com/features/units/includes/) could centralize the small amount of repeated backend and provider configuration. Explicit roots keep the target visible and avoid another CLI, cache and CI workflow. Terraform already orders the modules in each plan.

## Consequences

A Dev zone failure can interrupt outbound traffic in both zones. Dev cannot establish database failover time, zone resilience or production throughput. Replica counts alone cannot guarantee placement. Test these properties separately before relying on them.

Follow the [operator checklist](../runbooks/sandbox.md) to reinitialize Dev against the existing backend. [Move declarations](../../infra/environments/dev/moved.tf) preserve resource addresses across extraction. Review a fresh plan before applying. Stop on unexpected deletion or replacement. After state records the new addresses, reverting the code alone is unsafe.

## Revisit

Reassess [Terragrunt units](https://docs.terragrunt.com/features/units/) if separate owners need independent network and cluster lifecycles or repeated backend configuration starts drifting across projects. Require an ADR for a service substitution or a new exception to the shared controls.
