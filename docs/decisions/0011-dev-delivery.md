# Promote the Dev application through the monorepo

Status · Accepted

## Context

The [shared platform](0010-environment-parity.md) has one operator and one application release. Changing a cluster-local Application by hand leaves the desired release outside review. A separate repository would introduce another access policy and a second review queue for the same team.

## Decision

Keep the Helm chart, application and promotion record in this repository. The [publisher](../../.github/workflows/publish-cloud.yml) builds a reviewed commit once and proposes only its Git revision and immutable ECR digest in `infra/environments/dev/release.json`. A merge is the promotion decision. Changes to that file cannot trigger an image build.

An ApplicationSet polls that file on main and pins the chart at the recorded commit. The [bootstrap renderer](../../scripts/platform/release.mjs) binds the private registry, queue, namespace and source once per cluster. The AppProject permits only chart resource kinds. Runtime credentials and target identifiers stay outside Git. Argo CD reconciles changes and repairs drift. Operators approve removals explicitly.

Use [Dev Terraform](../../.github/workflows/dev-terraform.yml) for live planning and approved in-place service updates. Use separate GitHub environments and short-lived AWS roles. Keep identity bootstrap, destructive operations and platform creation with the operator. CI has no Kubernetes credentials. The operator owns the initial Argo CD installation and SQL credential provisioning.

## Consequences

A chart change ships with a reviewed release. Revert the promotion file to the previous pair for application rollback. Keep migrations backward compatible. A rollback cannot reverse committed data changes. Protect main and review workflow, chart and release diffs carefully. A malicious approved workload could use its runtime permissions. Treat all contributors who can merge those changes as trusted deployers.

The public repository exposes release timing and digests. Restrict access to Terraform state and saved plans in S3. A single operator can approve their own Dev run. This provides a deliberate pause without independent review.

## Revisit

Split the release repository if a separate team needs exclusive promotion rights, release metadata becomes confidential, or another service needs an independent release process. Revisit delegated Terraform permissions when a concrete change needs broader access. See the [operator guide](../runbooks/dev-delivery.md).
