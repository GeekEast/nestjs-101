# Dev delivery

Use the [sandbox checklist](sandbox.md) for identity, cost and cleanup. Only the Dev root is automated. Initial platform creation, CI trust, cluster bootstrap and teardown are manual. Local contributors and pull requests use mocks.

## Establish CI trust once

1. Protect main with current PRs and the GitHub Actions checks `verify`, `offline` and `bazel-gate`. Allow Actions to create PRs. Keep the bypass list empty. Create GitHub environments `dev-plan` and `dev-apply`. Select only the branch `main` in each deployment policy. Require a named reviewer for `dev-apply` and disable administrator bypass. The solo Dev owner may approve their own dispatch. Configure these controls **before** AWS trust. An environment subject replaces the branch in the OIDC token.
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

For a read-only resource tree and sync history, enroll the [private Argo CD dashboard](argocd-dashboard.md) separately. Remove its Ingress before uninstalling the Tailscale operator.

## Promote and recover

Start with [promotion diagnosis](developer.md#diagnose-a-promotion) for the affected component and main Actions run. Compare the result with live state before retrying.

Web has a [separate promotion and rollback procedure](web-delivery.md). Preserve all three portal release records when promoting the backend.

If private ingress is enrolled, [remove the Tailscale routes](tailscale.md#revoke-and-remove) while the controller and cluster are still available.

For clusters enrolled in [Dev operations](operations.md), preserve the `--operations` switch when re-rendering the ApplicationSet. After a separately approved [persistent workflow cutover](durable-workflows.md), preserve `--workflows` instead. It includes all operations settings. After [permission projection](authorization.md#private-dev), preserve the selected `--project-authorization` or `--enforce-authorization` flag instead. Both include persistent workflows. Include the operations controller and separate state in the manual teardown sequence.

Merge reviewed application changes to main to publish automatically. Check migrations and compatibility with the currently running peer before merging. For a first release or a retry dispatch [Publish CareFlow image](../../.github/workflows/publish-cloud.yml) or [Publish CareFlow Web](../../.github/workflows/publish-web.yml) on the latest main.

Install a private GitHub App only on this repository with contents and pull requests write access. Disable webhooks. Set the repository variable `DEV_PROMOTION_BOT` to the App slug followed by `[bot]`. Limit the `dev-promotion` environment to the main branch and store `PROMOTION_CLIENT_ID` and `PROMOTION_PRIVATE_KEY` there. Rotate the key in that environment and confirm a successful release before revoking the old key. Keep the App out of all bypass lists.

The [Web caller](../../.github/workflows/publish-web.yml) must explicitly pass the two environment secret names declared by the reusable publisher. [GitHub resolves the values in the job that selects the environment](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows). Keep the key out of repository secrets and the image build job.

Use the [Bazel image targets](../engineering/bazel.md#build-release-images) for local release rehearsals. The API and up to three portals can build concurrently. Each target has its own publication queue. A shared queue serializes eligible PR updates and merges. Both use [Actions queueing](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) to retain multiple pending jobs. Never infer freshness from queue position. If a job is cancelled or the queue fills, compare current pins and dispatch the missing target on the latest main.

Only peer release files may change between build and promotion. An intervening edit or rollback to the same target invalidates the build even if the final diff is empty. The publisher uses the App token to open or update the PR and uses the repository token for the protected merge. It compares the bot PR with the ECR result and waits for all three jobs from the App-triggered [pull request workflow](../../.github/workflows/dev-promotion.yml). It repeats the comparison before merging the exact head.

- Ordinary and mixed changes run full verification and the kind preview. The [focused release checks](../decisions/0017-dev-pr-checks.md) cover a single Dev record. Keep API and Web pins in separate PRs. Dispatching checks manually cannot satisfy branch protection.
- For an automatic promotion, `verify` checks the exact Git tree, pin, language, context and release tests. `bazel-gate` validates the single release record and exact parent without rebuilding the pinned image. `offline` checks the same tree and renders the matching chart with synthetic inputs. The parent must be current main. Extra files, a different PR author or head, and untrusted branches fail closed.
- GitHub HTTP 502, 503 and 504 during promotion validation or merge trigger up to three retries after 1, 2 and 4 seconds. Every new merge request requires a fresh check of the proposal and the successful App run. A lost merge response can still trigger the normal refresh once the publisher confirms the same PR, exact merge parents and release tree. Even the last ambiguous merge gets a final read. A changed proposal, denied request or conflict stops the publisher.
- On failure inspect the build, validation run and PR. Retry the publisher on current main. Never merge a stale proposal. For manual rollback restore one complete file from a previous main release in an up-to-date PR. The checks compare the blob against first-parent history. Review and merge by hand. Terraform apply remains a separate reviewed operation.

Watch the ApplicationSet conditions, Application sync revision, PreSync job and deployment readiness. For the three portals follow the [blue-green checks and recovery](release-rehearsal.md#ef-04--check-the-candidate-before-switching-traffic). A merged pin can still have a failed candidate. Verify the running digest on every role. Exercise a synthetic booking and its timeline. For rollback revert the release file to a previous working revision and digest by PR. Repair incompatible migrations forward. For a failed hook fix the source and publish a new revision.

Before manual teardown stop publication, remove the ApplicationSet first, then the Application, workloads, namespaces and controller. Remove the separate CI roles through their operator-owned root before removing the platform OIDC provider. Review each destroy plan independently. Empty only the Dev image repository. Keep the bootstrap budget and state bucket. Follow the [residue checks](sandbox.md#close-the-experiment).

## Release a portal that needs a new API

API and portal builds can finish in either order. A promotion merge records intent. Only private checks can see whether the migration and the running processes have converged.

1. Prefer an additive endpoint with a tested previous-version path. For example, the inbox can still read the old board when search returns 404. Keep authentication and authorization errors visible. Never replay a write as a fallback.
2. Run `pnpm release:dependencies`. Resolve dynamic paths, review shared readers and run `pnpm release:dependencies --write` to refresh the [three operation lists](../../infra/web/required-api.json). Commit the diff with its consumer. Check fields and behaviour with the [compatibility and release rehearsal](release-rehearsal.md). Moving from the initial partial lists to generated ones requires the readiness step below for each expanded portal.
3. Release the additive API first. The [promotion guard](../../scripts/platform/dev-compatibility.mjs) checks candidate portal requirements against the pinned API contract. It checks API proposals and rollbacks against the three pinned readers. In automatic mode each selected portal waits for [private Kargo and runtime checks](release-rehearsal.md#e3--operate-hosted-feedback). The image can exist in ECR while the previous pin continues serving. The wait holds no shared lock. On timeout inspect the candidate and dispatch the affected portal on current main.
4. Only in manual recovery mode, new dependencies without confirmation hold the image outside the queue. From a trusted checkout on the private network, run `pnpm dev:release --api-ready`. The command prints a confirmation only when the API matches its Git pin, Argo reports a successful healthy sync, the migration succeeded and the running roles match the digest. Exercise the new operation with synthetic data. Dispatch [Publish CareFlow Web](../../.github/workflows/publish-web.yml) on main for the affected portal, using the confirmation as `api_ready`. Repeat the check if main changes before dispatch, the API pin changes or the confirmation is older than 30 minutes at proposal or merge time. A retry also checks expiry.
5. Verify `pnpm dev:release` and the affected portal journey. Before a manual rollback verify the historical reader against the live API. Revert dependent portals before removing operations. Allow time for older tabs to drain.

The manual confirmation is a trusted operator's statement. Gated portals ignore this input. Anyone with dispatch access could reconstruct it. CI checks the revision, digest and freshness without access to the cluster. It cannot detect a later outage. Manual rollback PRs require historical records, compatible operations and payloads, a matching migration boundary, a chart that still supports the target controller and human review.

## Read the release timings

The [timing report](../engineering/testing.md#build-timings) groups API, Patient, Clinician, Support and historical combined Web releases separately. Each portal sample pairs its own publisher with its own promotion. A failed matrix peer leaves successful samples intact. Image build time excludes queueing. Push to promotion includes time spent waiting for earlier matrix jobs. Check the linked runs for missing, skipped or inconsistent steps. Reusing a digest supplies no build duration. A portal omitted by selection supplies no sample. Measure Argo convergence independently.

## Private refresh

The [refresh decision](../decisions/0052-dev-refresh.md) preserves Git as the release authority. The operator manages [the queue and roles](../../infra/refresh/main.tf) separately from Dev. Initialize the root with the private backend bucket and the same project and immutable GitHub subject prefix as the CI root. Validate and test with the mock provider. Review the saved plan and obtain approval before apply. Expect one queue, two roles, two policies and one Pod Identity association.

Before enabling the workflow, review the [consumer](../../scripts/platform/refresh-consumer.mjs), the current API pin and the target sandbox context. Render from the repository root. Keep the output private. The dedicated namespace must have no other owner.

```bash
set -eo pipefail
printf '%s' "$TF_VAR_account_id" | node scripts/platform/refresh-render.mjs | kubectl --context "$CTX" apply -f -
kubectl --context "$CTX" -n careflow-dev-refresh rollout status deployment/careflow-dev-refresh
```

The render pins the API runtime from the checkout, independently of subsequent releases. Re-render from a reviewed checkout for runtime fixes. Confirm a successful promotion, the consumer's acceptance log and the ApplicationSet controller refresh, then check `pnpm dev:release` for the API and all three portals. Measure promotion merge to sync start separately from sync completion and health.

If notification fails, inspect the refresh job, Pod Identity association, Pod logs and internal controller service on port 7000. Wait for Git polling before intervening. Never repeat a merge to resend a hint. Disable the sender first for rollback. Remove the operator-owned Deployment, ConfigMap, NetworkPolicy, ServiceAccount and empty dedicated namespace before separately reviewing teardown of the refresh Terraform root. Keep the application queues untouched.
