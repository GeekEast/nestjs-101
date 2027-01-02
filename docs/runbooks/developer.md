# Find and diagnose CareFlow

Use the [Cloud contract](../../apps/api/openapi.json), [build history](https://github.com/GeekEast/nestjs-101/actions) and the read-only commands below. See [ADR 0020](../decisions/0020-developer-cli.md) for the boundaries.

Start at the [environment directory](../generated/environments.md). It works without credentials. Use the CLI from the repository root after `pnpm install --frozen-lockfile`. Discovery reads local tools and live status on demand. Keep terminal output and JSON private because they can include private hostnames. The commands do not change credentials, switch clusters, start services or write reports.

| Goal | Command | What to expect |
|---|---|---|
| Inspect architecture offline | `pnpm dev:catalog` | Owners, workspace imports, API and resource edges |
| Inspect current Dev | `pnpm dev:status` | Argo CD revision and health, ready replicas, restarts, migration and image digests |
| Verify a promotion | `pnpm dev:release` | Compare API, Patient, Clinician and Support release pins on main with Argo CD, workload templates and running image IDs |
| Read structured events | `pnpm dev:logs api` | Selected fields from the last 15 minutes, up to 50 lines per pod. Also accepts `worker` and `relay` |
| Find available links | `pnpm dev:links` | Local, Dev and published previews, grouped by source |
| Inspect GitOps | `pnpm dev:links --env dev` then `pnpm exec node scripts/platform/argocd-viewer.mjs copy` | [Read-only Argo CD](argocd-dashboard.md) with the enrolled Windows profile |
| Find local ports | `pnpm dev:links --env local` | Web and API configuration plus running observation labs |
| Get machine-readable Dev links | `pnpm --silent dev:links --env dev --json` | A JSON object with links, warnings and unresolved host labels |
| Check a PR | `pnpm dev:links --env preview` | Patient, Clinician, Support, Web and Swagger for active, published preview heads |
| Diagnose Dev | `pnpm dev:doctor` | Tailscale, Kubernetes, active portal selectors and running images, desired and ready replicas, HTTP status and response time |
| Diagnose the local lab | `pnpm dev:doctor --env local` | Probe the configured Web and API and any discovered observation services |

## Contributor journey

Use a trusted checkout for every command that can reach GitHub or Kubernetes. The CLI never dispatches, approves, merges or rolls back a release.

### Start offline

Fetch the base once with `git fetch origin main` and install with `pnpm install --frozen-lockfile`. Run the following from the repository root. This exercise needs no cluster, local stack or credentials.

```sh
pnpm dev:doctor change
pnpm exec node --test scripts/platform/contributor.test.mjs scripts/platform/pr-demo.test.mjs
```

Try a focused change. Add a case for a cancelled publication in the [diagnosis tests](../../scripts/platform/contributor.test.mjs), rerun both commands and inspect the reported check groups. A tooling change under `scripts/platform` selects cluster, Terraform and Bazel checks with no portal rebuild. Find local ports with `pnpm dev:links --env local` and use `pnpm dev:doctor --env local` once the services are running.

The planner compares the working tree with the local `origin/main`, including untracked, non-ignored paths. Stage new files before relying on context checks. The [CI selector](../../scripts/ci/plan.mjs) estimates extra checks and the [portal selector](../../scripts/ci/dev-portals.mjs) identifies Web inputs. Required checks still run. A Preview label or full CI setting expands coverage. Review `pnpm context:review origin/main`, update affected guidance, run `pnpm context:sync` and inspect the diff. Finish with `pnpm context:policy origin/main`, `pnpm check` and `pnpm test` as in the [change workflow](../../CONTRIBUTING.md#change-workflow).

### Verify the deployed change

After [private publication](private-previews.md#review-a-change), run `pnpm dev:doctor preview PR_NUMBER FULL_HEAD_SHA` with GitHub and cluster read access. Pass the reviewed 40-character commit. Omitting it checks the current head. A moved head stops before cluster inspection. The [demo verifier](../../scripts/platform/pr-demo.mjs) checks the trusted publication, release record, Argo and running images, then rechecks for races. An unchanged component can reuse an older image. Proceed only on `verified`. Use `pnpm dev:links --env preview` privately for the browser journey.

### Diagnose a promotion

Use the numeric Actions run ID from the main publication URL, not a PR number or job ID. Run `pnpm dev:doctor promotion clinician RUN_ID` with GitHub read access. Choose `api`, `patient`, `clinician` or `support`. Each result describes one component and the latest attempt observed. Recheck after a rerun.

| Result | Next action |
|---|---|
| `held` | Confirm a manual dependency hold in the job summary. Follow [API readiness](dev-delivery.md#release-a-portal-that-needs-a-new-api) before dispatching. |
| `observation-failed` or `pin-failed` | Check [observer freshness](release-rehearsal.md#e3--operate-hosted-feedback), intervening commits and the API pin. A changed API invalidates earlier admission. Verify the new API and request fresh admission for affected portals only. |
| `merged` or `refresh-failed` | Check `pnpm dev:release` privately against the reported source. Verify rollout and [refresh](dev-delivery.md#private-refresh) before smoke tests. A merged pin alone cannot establish what is serving. |
| Pending, failed or incomplete evidence | Wait for running jobs or inspect the exact [promotion and recovery](dev-delivery.md#promote-and-recover) steps. Do not infer a hold from a missing job. |

For an offline recovery exercise run `pnpm exec node --test --test-name-pattern=held scripts/platform/contributor.test.mjs`. The fixture distinguishes a published image waiting for approval from an observer failure and an invalidated pin.

Only the three new subcommands return reduced summaries suitable for an engineering report. Use `pnpm --silent dev:doctor change --json` or append `--json` to the other two. Exit 0 means this stage passed, 1 means wait or act, and 2 means invalid arguments or insufficient evidence. Keep discovery output, provider logs, readiness confirmations, PR bodies and private endpoints out of shared reports.

## Reusable test accounts

| Purpose | Where to start |
|---|---|
| Routine Dev verification | Check `pnpm dev:release` and `pnpm dev:doctor --env dev`, then run `pnpm dev:smoke` on an authorized Windows checkout. Use `pnpm dev:login all` for [isolated synthetic sessions](dev-portals.md). |
| Verify the identity provider | Open the intended private origin. Use **Continue with Google** for a synthetic patient or **Continue with Auth0** for provisioned staff. Follow [hosted login](hosted-login.md). Password helpers cannot authenticate these sessions. |
| Local lab or private Preview | Use the password-mode instructions below. For Support, see [desk and manager access](private-previews.md#support-acceptance). |

Sign in first. Staff can switch authorized workplaces in the header. New patients confirm a service before joining a clinic. See [clinic-free sign-in](../decisions/0064-clinic-free-sign-in.md).

### Password mode

For password mode, verify North clinic after sign-in when following the sample schedule. Use `doctor` or `second` on the clinician host. On the patient host register a fictional member once with a unique handle such as `p_river` and keep the test password in your own password manager. Both accounts survive application releases in the same database. Sessions expire separately. Use fresh patient credentials for each preview. Only the synthetic `doctor` may intentionally share a test password across these private labs.

On Windows, an authorized operator can run `pnpm clinician:copy pr-N doctor` with the current PR number. Use `second` for the alternate practitioner. The helper reads the effective credential inside the API Pod and requires pod exec access. Replacing that Pod resets generated credentials but preserves the [optional doctor override](private-previews.md#preview-doctor). A portal-only rollout preserves both.

Only on a password-enabled Dev installation does `pnpm clinician:copy dev doctor` apply. It reads one field from the synced API Secret. Verify the target before pasting, clear the clipboard afterwards and never publish credentials or grant cluster access for a login.

## How to read the results

Run `pnpm --silent dev:release --json` for machine-readable output. The four commands above support `--json`. For status and release, exit 0 means healthy, 1 means observed drift or incomplete rollout, and 2 means inspection failed. A clean status alone cannot establish that the deployment matches main. The release command uses the GitHub CLI to read all four pins at one main commit. The API and each portal can have different source revisions. It never dispatches a workflow, changes a pin or syncs Argo CD.

Use a trusted sandbox kubeconfig. For non-default host settings keep only `KUBECONFIG`, `AWS_PROFILE` and `CAREFLOW_KUBE_CONTEXT` in the ignored root `.local/discovery.env`. Process variables win. CI ignores this file. Live status needs list access for Pods, Deployments and Jobs in `careflow` and Applications in `argocd`. Logs additionally require pod log access. The CLI omits free text, tokens, unrecognized paths and identifiers. Empty output can mean no supported structured events. Nginx access logs are disabled.

- **Configured** links are candidates. The local API uses `PORT`, then the root `.env`, then the [example](../../.env.example). If Vite chooses another port, set `CAREFLOW_WEB_PORT` to the port it printed. Run `pnpm cloud:observe` to exercise a disposable dashboard. Docker discovery selects loopback bindings for active lab projects.
- **Ingress** links come from the [approved routes](../../infra/tailscale/ingress/services.yaml) in the careflow namespace. The CLI accepts the Sydney sandbox EKS ARN from the current context or `CAREFLOW_KUBE_CONTEXT`. Point `KUBECONFIG` at your existing private file if needed. Without cluster access, the Tailscale CLI can resolve matching peer names. A working HTTPS endpoint does not prove the workload is fully replicated.
- **Preview** discovery uses the signed-in GitHub CLI. It checks the open PR, owner, repository, labels and current revision against the [bot comment](../../scripts/platform/preview-comment.mjs). A published link may need time to become ready. The doctor never probes comment URLs.
- **Doctor** defaults to Dev and also accepts `--json`. HTTP probes require 200 within five seconds and do not follow redirects. Grafana uses its health endpoint. A successful response does not verify an authenticated dashboard or booking. Exit 1 means a required check failed or could not be verified. Exit 2 indicates invalid input or configuration. Link discovery stays usable when a tool is missing.

## Recovery

1. Check `tailscale status`, the [enrollment guide](tailscale.md) and your selected sandbox context. Use `kubectl config current-context` to verify selection. If HTTP passes and Kubernetes is unavailable, check credentials and control plane reachability before investigating the app.
2. For missing replicas or HTTP failures, inspect [delivery operations](operations.md) and [GitOps](dev-delivery.md). Use the existing [Web](web-delivery.md), [API](../cloud.md#promote-a-release) or [Grafana](operations.md#investigate-delivery) port-forward instructions for independent checks.
3. For a missing PR, check its [preview lifecycle](private-previews.md) and `gh auth status`. For missing local links, check `docker ps` and the actual lab ports.

## Updating the directory

For the shared Web workspace, list the independently deployed portal names in `careflow.dev/portals` in the order defined by the [image components](../../scripts/ci/components.mjs). Each has a `careflow-` Application and one matching [Dev Rollout](release-rehearsal.md#operate-dev-portals). The active Service must select the stable Pod hash. A ready candidate does not establish that the requested version serves traffic. For other apps, set `careflow.dev/deployments` to comma-separated role suffixes and `careflow.dev/argocd` to its Application name. Declare a migration role only on its owning release. Inspect `pnpm dev:catalog --json` before running `pnpm context:sync`. Duplicate providers, repeated roles and cycles in imports or declared dependencies fail validation.

The [link definitions](../../scripts/platform/directory.mjs) join checked-in Ingress labels, API defaults and Compose mappings with stable service paths. Update the source when a service moves. Use [context maintenance](../engineering/context.md) to regenerate and review the result.

The [root location](../../catalog-info.yaml) lists Backstage descriptors. Add one component per shipping workspace under `apps` or `packages`, named after the package with `@careflow/` replaced by `careflow-`. Register its path in the root location. Use an existing group and system, declare service dependencies and provided or consumed APIs, and keep credential values out of the catalog. The maintainer group is a logical owner and grants no access.

The [catalog](../generated/software-catalog.md) describes ownership. The [system graph](../generated/system-dependencies.md) combines declared relationships with package imports. The [workspace graph](../generated/workspaces.md) includes build and test dependencies. The [domain ontology](../domain/ontology.md) describes business relationships. A new process role alone does not warrant a separate software component. Catalog-only changes run verification without publishing application images.
