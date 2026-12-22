# Dev delivery

Use the [sandbox checklist](sandbox.md) for identity, cost and cleanup. Only the Dev root is automated. Initial platform creation, CI trust, cluster bootstrap and teardown are manual. Local contributors and pull requests use mocks.

## Establish CI trust once

1. Protect main with PRs and required verification. Create GitHub environments `dev-plan` and `dev-apply`. Select only the branch `main` in each deployment policy. Require a named reviewer for `dev-apply` and disable administrator bypass. The solo Dev owner may approve their own dispatch. Configure these controls **before** AWS trust. An environment subject replaces the branch in the OIDC token.
2. Set repository Actions secrets `CAREFLOW_ACCOUNT_ID` and `DEV_ADMIN_CIDR` with the verified Dev project ID and the operator's public IPv4 /32. Avoid GitHub-hosted runner addresses. Use the verified immutable repository subject prefix from the [OIDC check](sandbox.md#read-only-project-checks). Keep the existing publisher role scoped to main.
3. After the platform creates its GitHub provider, set `TF_VAR_github_prefix` to that prefix without the branch suffix. As the operator, initialize [CI identity](../../infra/ci/main.tf) like Dev with the same private bucket and project guard. Its key is `ci/terraform.tfstate`. Review the separate plan for two roles and two policies. Apply only the approved plan. Never grant the workflow rights to edit its own trust.

## Plan and review

Dispatch [Dev Terraform](../../.github/workflows/dev-terraform.yml) on main. The default is plan only. A no-change plan ends immediately. For a change, inspect the public count summary and privately read `reviews/<run-id>/review.txt` in the versioned state bucket. These objects can contain sensitive information. Do not post them in PRs or job logs. Keep them under the bucket's private retention and version cleanup policy.

Select `apply` to generate a fresh plan and request approval. Inspect **that run's** review before approving the environment. The job checks main, the exact plan digest, one-hour freshness and Terraform state consistency. Re-dispatch on expiry, drift or failure. Never reuse a previous approval. Only in-place EKS cluster, DB instance, queue and ECR changes are delegated. Use separate operator review for IAM, networking, additions, replacements and deletions. No scheduled destroy is configured.

## Install the application controller once

After [database initialization](../cloud.md#account-boundary), verify the private kubeconfig and exact sandbox context. Run these commands from the reviewed main checkout. Use a fresh namespace. Inspect existing installations before any retry.

```bash
set -eo pipefail
kubectl --context "$CTX" create namespace argocd
pnpm exec node scripts/platform/argo-core.mjs | kubectl --context "$CTX" apply -n argocd --server-side -f -
kubectl --context "$CTX" -n argocd rollout status deployment/argocd-repo-server
kubectl --context "$CTX" -n argocd rollout status deployment/argocd-applicationset-controller
kubectl --context "$CTX" -n argocd rollout status statefulset/argocd-application-controller
terraform -chdir=infra/environments/dev output -json sandbox | pnpm exec node scripts/platform/release.mjs --gitops | kubectl --context "$CTX" apply -f -
```

Argo CD Core has no public UI. The ApplicationSet waits for the first promotion. The Git generator reads only the release file on main. Its Application uses the pinned chart revision and digest. The controller can repair drift. Pruning is off. A missing file is never a rollback strategy.

## Promote and recover

Web has a [separate promotion and rollback procedure](web-delivery.md). Preserve its release record when promoting the backend.

If private ingress is enrolled, [remove the Tailscale routes](tailscale.md#revoke-and-remove) while the controller and cluster are still available.

For clusters enrolled in [Dev operations](operations.md), preserve the `--operations` switch when re-rendering the ApplicationSet. Include the operations controller and separate state in the manual teardown sequence.

Dispatch [Publish CareFlow image](../../.github/workflows/publish-cloud.yml) on main for the first release. Subsequent application and chart merges trigger publication. Verify the proposed revision belongs to reviewed main, compare its digest with the successful build and ECR, review migrations and approve bot-triggered checks if prompted. Merge the promotion PR to release. A new build can refresh the open PR. Recheck its head before merging.

Watch the ApplicationSet conditions, Application sync revision, PreSync job and deployment readiness. Verify the running digest on every role. Exercise a synthetic booking and its timeline. For rollback revert the release file to a previous working revision and digest by PR. Repair incompatible migrations forward. For a failed hook fix the source and publish a new revision.

Before manual teardown stop publication, remove the ApplicationSet first, then the Application, workloads, namespaces and controller. Remove the separate CI roles through their operator-owned root before removing the platform OIDC provider. Review each destroy plan independently. Empty only the Dev image repository. Keep the bootstrap budget and state bucket. Follow the [residue checks](sandbox.md#close-the-experiment).
