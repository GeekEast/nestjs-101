# Rehearse an independent Patient release

[Decision](../decisions/0075-release-verification.md) · [Dev procedure](dev-delivery.md#release-a-portal-that-needs-a-new-api) · [API compatibility](../engineering/api-design.md#cloud-contract-workflow)

## EF-01 · Find dependencies

Use a full Git checkout and install the pinned workspace. Run `pnpm release:dependencies` after editing a portal. For each entry the report lists added requirements against that portal's released manifest, missing operations in the pinned API, fallback pairs and unresolved sources. A new requirement can merge alongside an additive API. The promotion guard still holds the affected portal until private readiness is confirmed.

The [source check](../../scripts/platform/portal-requirements.mjs) follows local runtime imports, re-exports and literal lazy imports. It resolves constant and union paths with TypeScript. Use the generated API client directly. Unbounded calls and unknown relative dependencies fail verification. Review indirect clients and role-specific branches manually. Shared modules count conservatively, with reviewed exceptions for paired Support routes and the reception desk. The Patient directory's API catalogue is a separate discovery surface.

Review the report, regenerate with `pnpm release:dependencies --write`, inspect the diff and run the check again. The first baseline expands the previous handwritten lists. Plan a private readiness confirmation on each newly expanded reader. Never remove a requirement to expedite promotion.

## EF-02 · Wait for the right API

On an amd64 Docker host install kind, kubectl, Helm, Git, curl and OpenSSL. Windows can use Git for Windows. Run `pnpm release:rehearse` from the repository root. It builds local API and Patient images and uses the existing isolated GitOps harness. Allow enough capacity for a one-node cluster, local registry, PostgreSQL, emulator, Argo CD, cert-manager, Kargo and Argo Rollouts. The [installer](../../scripts/platform/release-controllers.mjs) checks downloaded assets and pins controller images. No Dev credentials, hosted repository writes, public webhooks or paid services are involved.

```mermaid
sequenceDiagram
    participant G as Local Git
    participant A as Argo CD
    participant K as Kargo
    participant C as Private observer
    participant S as Emulated Parameter Store
    participant P as Local publisher
    participant R as Argo Rollouts
    G->>K: Patient candidate by Git revision and digest
    G->>A: API with failing migration
    K->>A: Wait for sync and health
    Note over A,K: Previous Patient continues serving
    G->>A: Forward repair
    A-->>K: Healthy and synced
    K-->>C: Promotion completed
    C->>C: Check candidate, revision, pods, migration and contract
    C->>S: Put readiness for this attempt
    P->>G: Resolve pending source, pins and contract
    P->>S: Read current readiness before queueing
    P->>S: Recheck version and freshness before writing
    P->>G: Select the waiting Patient image once
    G->>A: Pinned Patient manifest
    A->>R: Evaluate the standby version
```

[Kargo](https://docs.kargo.io/user-guide/reference-docs/promotion-steps/argocd-wait) watches a candidate commit in the disposable Git repository. Its Stage only waits. Check the source revision, pinned API digest, completed migration and live API, relay and worker pods using the [same runtime checks as Dev](../../scripts/platform/dev-state.mjs). Read the candidate requirements and target contract from their pinned Git objects. Keep the current release if anything disagrees. Replaying an accepted candidate produces no second change. [Negative tests](../../scripts/platform/release-gate.test.mjs) cover stale, superseded and misdirected signals.

### A · Inspect permissions

The [chart settings](../../infra/local/kargo-values.yaml) disable the dashboard API, external hooks, project management, garbage collection, Rollouts integration and chart-wide role bindings. The harness provisions [one fixed namespace](../../infra/local/kargo-access.yaml). The controller can watch Argo CD Applications and reconcile its project. Keep that project free of external credentials. It can read Secrets there. Both accounts can read cluster-wide Kargo metadata. Admission can read namespaces and request access reviews.

The harness impersonates both service accounts with their groups. Expect denial for application and Argo CD Secrets, changes to Argo CD Applications, workload changes in CareFlow and creation of namespaces and cluster role bindings. A failed authorization query or a missing role stops the exercise. Inspect the bindings before continuing. Never give Kargo a GitHub token.

### B · Verify recovery

The [driver](../../scripts/platform/release-lab.mjs) replaces the controller Pod during the failed migration and again after success, before accepting the candidate. Look for two different replacements, the same Promotion UID and a single Git selection after a simulated lost acknowledgement. Only repeatable waits run in Kargo. On replay the publisher checks the selected Git pin before considering another write. The failed migration must leave the previous portal usable. An errored or timed-out Promotion requires investigation and a fresh eligibility check.

### C · Check competing releases

Run `pnpm exec node --test scripts/platform/promotion-race.test.mjs scripts/platform/dev-promotion.test.mjs`. The temporary Git histories cover a burst of builds, peer pin changes, a same-target rollback, reverted source changes and a held Patient image. Simulated GitHub responses cover an expired confirmation during retry and recovery after an ambiguous merge.

Run `pnpm model:check`. The bounded [promotion model](../../formal/Promotion.tla) allows three successive builds, a competing peer merge, an API change, three observations, expiry and replay. Expect a clean reference run and six counterexamples when individually dropping the current build, parent, readiness, duplicate, observation version and lifetime checks. The model assumes an atomic protected merge and visibility of the latest observation. It cannot prove queue fairness, SSM consistency or live health at merge time.

### D · Verify private feedback

Run `pnpm release:rehearse` for the Patient round trip. The harness uses the [local AWS Emulator](../cloud.md#local-aws-testing). The observer and publisher have separate functions in one process. The local driver simulates scheduling the publisher. No real AWS credentials, private callback or GitHub token are involved.

1. The observer runs the existing Kargo and runtime checks. It writes a compact result to `/careflow/release-lab/readiness/<portal>` with [PutParameter](https://docs.aws.amazon.com/systems-manager/latest/APIReference/API_PutParameter.html). The allowlist includes the attempt ID, portal, candidate commit, expected main commit, portal and API revision/digest pairs, observation time, schema and readiness. Keep provider messages and user data out. A failed inspection attempts to supersede the previous result with a negative one.
2. The publisher resolves both pins and the operation list from Git. It reads the latest [GetParameter](https://docs.aws.amazon.com/systems-manager/latest/APIReference/API_GetParameter.html) result without a version selector. Require the same positive value and version at admission and immediately before each merge attempt. Evidence expires five minutes after inspection began. Allow five seconds of skew for the storage timestamp. Rewriting old evidence cannot extend the observation lifetime.
3. Repeat the same inspection after controller replacement. The persisted timestamp and version must survive. An external rewrite, even with identical bytes, invalidates the original admission. Lost acknowledgements reconcile against Git. Run `pnpm exec node --test scripts/platform/release-gate.test.mjs scripts/platform/dev-promotion.test.mjs` for all three portal identities, malformed results, stale bases, transport failures, expiry and a simulated GitHub retry.

On refusal, keep the serving image. Recheck current Git and cluster state, request a fresh observation and start a new proposal. Never pin an old parameter version or convert a timeout into approval. If the observer cannot write a negative result, previous evidence may remain visible until expiry. The emulator does not verify IAM or cross-service consistency.

For the Dev counterpart see [hosted feedback](#e3--operate-hosted-feedback). Keep these credentials out of Kargo, previews and PR checks. Never wait for deployment inside the shared promotion queue.

### E1 · Reconcile outside the lock

The [local driver](../../scripts/platform/release-lab.mjs) uses the same Patient chart as the Dev pilot with a disposable Git URL. [ProjectConfig](https://docs.kargo.io/user-guide/how-to-guides/working-with-projects) enables Kargo automatic Promotion for exactly Patient. Only the repeatable Argo wait runs there. The driver simulates the protected queue and exercises the actual feedback port.

- Keep one writer per portal. Read the current slot after inspection. Preserve a matching result even after expiry. A fresh attempt must have a new ID. A negative transition invalidates the previous result. On a failed read never publish success. Still attempt to record a failed inspection.
- Poll every 15 seconds for up to ten minutes of admission time. Missing evidence never acquires the lock. Recheck the original identity, base and version inside it. The caller must enforce a job timeout and call the supplied guard before every merge attempt.
- In kind, Support advances main while Patient is queued. Reject the old parent and release the lock. Verify ancestry, diff and intervening commits, then read fresh evidence for that exact parent. Allow at most two parent advances. Replacing the source, changing the target or touching the API pin, including a change reverted before inspection, stops the attempt.
- Leave the selected image alone on timeout. Reconcile an ambiguous write against Git, then dispatch a fresh attempt from current main if needed. Never turn a timeout into manual approval. Use `pnpm exec node --test scripts/platform/release-gate.test.mjs scripts/platform/promotion-race.test.mjs scripts/platform/dev-promotion.test.mjs scripts/platform/kargo-access.test.mjs` for the deterministic clock, all three identities, lost replies, revoked decisions and real Git rollback histories.

### E2 · Review the inactive Dev pilot

Start in manual mode. Cloud preflight renders the chart and runs mock Terraform plans separately from the operator deployment.

1. Use the [CI identity procedure](dev-delivery.md#establish-ci-trust-once) to verify the immutable repository prefix, Sydney project, private state bucket and main-only `dev-promotion` environment. The reader requires that exact environment and `refs/heads/main`. The observer trust fixes the cluster, namespace and service account. Check for existing names and state before planning. Use the operator's clean shell and keep the files private.
2. Prepare [the separate root](../../infra/release-feedback/main.tf). Use a scratch checkout for offline validation if a real backend is already initialized.

```sh
cd infra/release-feedback
terraform init -backend=false -lockfile=readonly
terraform validate
terraform test
# Operator only, with the same account_id and github_prefix inputs as infra/ci
terraform init -reconfigure -lockfile=readonly -backend-config="bucket=$STATE_BUCKET"
terraform plan -out=../../.local/feedback.tfplan
terraform show ../../.local/feedback.tfplan
```

3. Expect a new `dev-release-feedback/terraform.tfstate` boundary, two roles, two inline policies, one Pod Identity association and three standard String parameters at `/careflow/dev/release/readiness/{patient,clinician,support}`. Start with `unverified`. Terraform ignores subsequent value changes. Refresh can still include observed values in state. Keep payloads free of credentials and personal data. Review the exact plan and all four IAM policies. Stop for separate approval before applying.
4. For local inspection run `pnpm exec node scripts/platform/release-platform.mjs` and render the separate access documents with `pnpm exec node scripts/platform/release-platform.mjs access`. Use the [installer's verified chart archive](../../scripts/platform/release-controllers.mjs) and render Kargo with `helm template kargo "$CHART" -n kargo -f infra/local/kargo-values.yaml -f infra/release-platform/controller.yaml`. Inspect cluster-scoped RBAC, webhook scope and certificates against existing cert-manager. The release drill checks both admission and effective reader permissions in kind.
5. The [manual Argo application](../../infra/release-platform/gitops.yaml) renders nothing by default. Its project permits only ProjectConfig, Warehouse and Stage. Keep the [observer](../../infra/release-platform/templates/observer.yaml) separate under operator control. Only render a reviewed observer digest with `observerImage` in the dedicated namespace. The synthetic image in preflight is for server dry-run only. Never run a general application image as the observer. Its role lists Pods in the application namespace, so never log raw objects.
6. Protect the three exact candidate branches before activating the publisher. Restrict creation and updates to the promotion App. Disallow deletion and force pushes even for this App.
7. Reserve 200m CPU and 512 MiB across three Pods on the workload pool. Check actual peak usage, node count, observer errors, stale evidence and queue wait. Inspect node retention after Preview teardown. If the pilot misbehaves, suspend candidate generation, stop the observer, remove the dedicated Stage and Warehouse under operator review and return to manual checks. Discard queued attempts. Leave selected pins, the shared refresh queue and business resources intact. Review infrastructure removal separately.

### E3 · Operate hosted feedback

1. Set the repository variable `DEV_RELEASE_GATE` to `manual` during bootstrap. Provision the E2 resources. Apply the access documents, install the verified chart with the two values files above and apply the restricted Argo project and application. Verify grants by impersonation. Use an explicit Dev context throughout.
2. Dispatch [Build Dev release observer](../../.github/workflows/release-observer.yml) on reviewed main. Resolve the immutable ECR tag `observer-<commit>` and check its digest. Render only the Deployment with `helm template release infra/release-platform -n careflow-dev-release --set-string "observerImage=$IMAGE"` where IMAGE includes the repository and digest. Review and apply with server-side apply. Check availability of the single replica. Never run the lab driver on Dev.
3. Set the release Application Helm parameter `enabled=true` and manually sync to the reviewed main revision. Inspect the ProjectConfig, Warehouse and Stage. Each Warehouse polls its own protected `dev-candidates/<portal>` branch. Verify that both the Warehouse interval and the controller ConfigMap setting `MIN_WAREHOUSE_RECONCILIATION_INTERVAL` are `30s`. The chart default floor of five minutes overrides a shorter Warehouse interval. Detection can still take longer during Git errors and retries. Until a first request creates a branch there is no eligible Freight. Set the repository variable to `patient` and dispatch Publish CareFlow Web for Patient.
4. Follow [admission](../../.github/workflows/release-attempt.yml) through the candidate commit, matching Freight, successful wait and SSM result. The [observer](../../scripts/platform/release-observer.mjs) reads immutable public Git data and uses Pod Identity for the three private slots. Check the Argo operation, running digests and dependency list independently with `pnpm dev:release`. Check that promotion touched one pin. Repeat the operator render and Argo sync with `allPortals=true` and set the variable to `all` for concurrent verification. An unset variable defaults to all. The API never waits on itself.
5. Publishing waits up to ten minutes per attempt. A successful observation expires five minutes from inspection. A peer-only conflict releases the shared lock and starts a new attempt on fresh main, at most twice. Other history changes stop admission. On missing feedback inspect branch, Freight, Promotion, observer logs and parameter version. Never copy an old result or edit a parameter to force readiness. After a node partition confirm the previous writer has stopped before restarting. Recreate alone cannot fence a partition.
6. Review project history weekly. With publication paused and the queue drained, retain at least the newest 20 Promotions per Stage and all active or referenced Freight. Only remove completed unreferenced history older than 30 days after reviewing the list. Controller garbage collection remains disabled.
7. To revert, set the variable to `manual`, cancel pending automatic runs, reconcile open promotion PRs against main and follow [manual confirmation](dev-delivery.md#release-a-portal-that-needs-a-new-api). Existing releases keep serving. Suspend the observer before maintenance. No controller ever needs a GitHub write token.

## EF-03 · Check old and new consumers

- Run `pnpm api:diff origin/main` with Docker. The baseline is the PR base plus the deployed readers' recorded contracts. Data comes from Git objects. The existing [oasdiff](../../scripts/contracts.mjs) check keeps component references and shared parameters. Identical specifications skip the container.
- A one-file [promotion](../../.github/workflows/dev-promotion.yml) checks the proposed reader against the selected API, or all pinned readers against a proposed API. This includes historical rollbacks. From a full checkout of the pin PR with its base fetched as origin/main, run `node scripts/contracts.mjs release patient` or substitute clinician, support or api. An API rollback fails closed when a current TypeORM migration source or the migration runner changed. The check compares source files. Review external SQL and data changes separately.
- The rehearsal uses the booking operation to prove a new optional request field is safe. A new required input or a missing required response field must produce the expected oasdiff error. Keep both client generations working until older tabs and rollback pins retire. Expand storage before writers depend on it. Defer destructive changes to a separately reviewed release.
- With the local Compose database running, run `pnpm exec tsc -b test` and `pnpm exec node --test test/dist/continuity.test.js`. The legacy inbox GET and paged search read the same revision. A stale write returns 409. Check access from the unrelated clinician. The suite also checks that rollback cannot discard saved history.
- After `pnpm storybook:build`, run `pnpm exec playwright test --grep "compatibility on HTTP|previous API keeps"`. Browser fixtures simulate an old server and error responses. Only a missing search or notification endpoint may choose the older reader. A rejected session or server failure must never trigger a downgrade. Support action search remains mandatory.

## EF-04 · Check the candidate before switching traffic

The [Patient exercise](../../scripts/platform/patient-rollout.mjs) uses the [same portal chart](../../infra/web/templates/web.yaml) as Dev for [blue-green delivery](https://argo-rollouts.readthedocs.io/en/stable/features/bluegreen/). Argo Rollouts selects between two internal Services. A bounded AnalysisRun reads the Patient page, its JavaScript asset and API readiness through Nginx. Watch the active Service selector during the failed trial. The old replica must continue to serve, even when the candidate has a working HTML readiness probe but a missing bundle. Restore the last good desired state in local Git. Treat irreversible database changes as a forward repair.

Look for the successful migration repair, active Patient image, failed candidate analysis and reconciled rollback in the output. The harness deletes its named cluster, temporary Git server, registry and throwaway image tags on exit. As with the existing lab, locally built preflight images remain cached. After a host interruption, inspect `kind get clusters` and identify the exact name from that run before cleaning up. Never point these exercises at a shared cluster.

### Operate Dev portals

1. Use a full trusted checkout at main and the verified Dev context. Stop concurrent portal publications during the initial transition. The [installer](../../scripts/platform/rollout-controller.mjs) takes the same private JSON on stdin as [release.mjs](../../scripts/platform/release.mjs). Render with `node scripts/platform/rollout-controller.mjs`. Inspect the four CRDs, namespace Role, controller and three analysis templates. Apply the CRDs with server-side apply before the namespace resources. Wait for discovery and the controller. Refresh the analysis templates after upgrading the pinned API runtime. No application secrets or tokens belong in the probe Pod.
2. Migrate one portal at a time after its pin selects a chart supporting progressive delivery. Render that chart with the current ECR digest, portal, progressive enabled and full pin revision. For the first sync use a temporary internal Service named for the portal with the suffix `-warmup` as the active Service. Rename only the active Service and its reference. Apply the two isolated Services and Rollout. Keep the original Deployment and real Service serving. The first ReplicaSet skips automatic analysis, so explicitly run the smoke template against the candidate hash and require success.
3. Apply the [portal generator](../../scripts/platform/release.mjs) with `--gitops --patient` or the corresponding staff flag. Refresh the ApplicationSet. The project admits Services and Rollouts. Argo CD leaves only the Service hash selector to Argo Rollouts. Confirm the stable hash, endpoint, digest and private page through the original Service before retiring the original Deployment and warmup Service. During bootstrap failure keep the Deployment and restore its selector and previous generator. Never overlap their Pod selectors.
4. Publish a fresh source revision. Observe its AnalysisRun and the active selector. Three checks five seconds apart must reach the expected Pod hash, portal HTML, nonempty JavaScript and proxied API readiness. A failed Job has no retry and a 100-second deadline. Stalled progress aborts after 180 seconds. Argo Rollouts retains the old ReplicaSet for 30 seconds after switching. Check `pnpm dev:release` and `pnpm dev:smoke --with-peer`. The synthetic check does not establish authenticated business health.
5. If analysis fails, confirm the old Service still serves. Inspect the AnalysisRun and Job. Restore the previous compatible pin by protected PR or publish a repair. Historical charts without a Rollout cannot pass the pin check. Keep the controller running until all Rollouts are retired. Never delete shared CRDs as a rollback step.

## EF-05A · Replay a release locally

Run `pnpm lab:devlake` with Docker Compose. Allow a few minutes for the first migrations. Open the printed loopback Grafana URL. Use the printed `pnpm lab:devlake down <lab-project>` command to remove just that run and its PostgreSQL volume. For a self-cleaning run use `pnpm lab:devlake test`.

The [runner](../../scripts/platform/devlake-lab.mjs) uses a new [Compose project](../../infra/local/devlake/compose.yaml) and temporary credentials per run. Only Grafana publishes a port. Anyone on this machine can view its fixed replay. Its database login can read a [restricted view](../../infra/local/devlake/report.sql). Keep the lab free of real credentials and patient data. No account, cloud access, live cluster or GitHub webhook is needed.

The snapshot pairs [one Web workflow](https://github.com/GeekEast/nestjs-101/actions/runs/53093445311) with three promotion merges and the first observed healthy, active Service for each revision. Expect [Clinician](https://github.com/GeekEast/nestjs-101/pull/298) at 43 seconds, [Support](https://github.com/GeekEast/nestjs-101/pull/299) at 40 and [Patient](https://github.com/GeekEast/nestjs-101/pull/300) at 40. Polling adds delay. These intervals start at each pin merge and exclude the build and Kargo wait.

Each portal has a separate DevLake webhook connection. The environment, component and pin merge identify a deployment. All three share a source commit. With one synthetic rejection and two confirmed portals the panel must return only two rows. After Patient succeeds the runner stops DevLake and checks all three rows through Grafana. It recreates all containers with the same volume, checks the panel before resending and replays the successful webhooks. Expect four stored outcomes and three successful rows. This exercise uses a fixed Dev query. It does not measure production DORA metrics or connect to live release automation.

## EF-05B · Inspect GitHub history locally

With Docker Compose, a full checkout and read access through the GitHub CLI, run `git fetch origin main` then `pnpm lab:devlake github`. Open the printed Grafana link. Each run creates a new snapshot and prints its own removal command. Use `pnpm lab:devlake github-test` to verify and clean up immediately. The offline EF-05A replay stays independent.

The [collector](../../scripts/platform/devlake-github.mjs) reads public metadata on the host. The internal DevLake webhook receives merged PR numbers, dates, commit IDs and image attribution. It receives no original titles, authors, descriptions or credentials. GitHub Actions timings live in a [separate lab table](../../infra/local/devlake/github.sql) alongside the plugin tables. Grafana reads only three reporting views. Anyone on this machine can view the snapshot. No permanent GitHub integration or inbound endpoint is needed.

- **Merged PRs.** Take merged entries among the 25 most recently updated closed PRs targeting main. Compare the merge against its first parent with the existing image input rules. An isolated Dev pin edit counts separately. Missing Git history or unsupported inputs show as unknown. A shared PR counts once per affected component and once in the PR table. Neither a changed input nor a pin proves rollout.
- **Workflow health.** Sample the latest 60 PR runs per workflow, including superseded heads. Inspect the two actual matrix jobs on the latest 20 Bazel runs. Failure percentage is failures divided by successes plus failures. Keep cancellations, skips, reruns and other or unavailable outcomes outside that denominator. Successful durations use nearest-rank percentiles with P95 from 20 timed samples. Workflow elapsed time runs from creation to last update including queue time. Job time runs from start to completion.
- **Final head.** A run must start within the PR lifetime, match its full head SHA and agree with any supplied PR references. Leave ambiguous matches unlinked. Show the latest run per workflow. A dash means missing evidence. Different sample windows can leave gaps. Use [build timings](../engineering/testing.md#build-timings) for the combined required-check clock.

The runner redelivers a PR, checks row counts, then queries every panel through Grafana and compares it with the input. Follow a failed run link to investigate. A failed CI run alone does not establish a deployment failure.

## EF-05C · Trace a portal release

Use a full checkout, GitHub CLI read access and Docker Compose. No AWS session or cluster connection is needed for the replay.

```sh
git fetch origin main dev-candidates/patient dev-candidates/clinician dev-candidates/support
pnpm lab:devlake trace
```

Open the printed loopback URL. Follow the source PR, run or pin links in Grafana. Use the printed cleanup command or run `pnpm lab:devlake trace-test` for a self-cleaning check. The [collector](../../scripts/platform/devlake-trace.mjs) reads job and PR metadata on the host. The [view](../../infra/local/devlake/trace.sql) joins the two PRs with DevLake deployment evidence by portal, source and selected pin. Each selected pin gets one row even if its proposal had to retry.

- [Push from #294](https://github.com/GeekEast/nestjs-101/actions/runs/53092463009) selected pins #295–297. No matching active-selector timeline was saved. Expect three unobserved rows and no deployment durations.
- [Manual publication at #297](https://github.com/GeekEast/nestjs-101/actions/runs/53093445311) built the exact merge of a Support pin. It selected #298–300. The merge-to-healthy clock includes 169 seconds before the manual dispatch. From run creation, expect Clinician at 210 seconds, Support at 352 and Patient at 457. Each has its own digest and one, two or three admission attempts respectively.

**Read the clocks.** Queue sums job creation to start for publish, observe and propose. Gate sums compatibility, candidate publication and Kargo readiness polling across attempts. It cannot isolate controller execution. Other includes selection, setup, proposal checks and merge. Switch runs from pin merge to the first observed healthy active selector, including reconciliation and polling delay. Argo CD confirmation is a separate check with no exact sync timestamp. The chart groups elapsed seconds by category. Use it to compare totals, not event order.

**Trace another run.** Pass a local file to `pnpm lab:devlake trace <file>` following the [snapshot format](../../infra/local/devlake/releases.json). Supply the source PR, first-attempt Web run and corresponding merged pin PRs. The collector requires one Git candidate in each wait window, the selected parent and matching image and API pins. Missing Git history, ambiguous attempts and inconsistent clocks stop the import. An absent observation remains unobserved. A mismatch remains unverified. Neither creates a successful deployment.

Only attach a sanitized observation from the same rollout. Capture the first progressing target and healthy active selector in UTC, successful candidate analysis and the [release check](dev-delivery.md) for the same revision and running digest. The included snapshot combines active Service and Rollout samples with a subsequent matching release check. Never import raw cluster objects or credentials. This manual input is evidence for local analysis only.

**Exercise recovery.** Run `pnpm release:rehearse` separately. The disposable kind cluster measures Kargo discovery and approval during an intentional migration failure, checks the promoted Patient hash and running image, rejects a broken bundle and times Git reconciliation back to the previous healthy release. Detection starts at the bad pin. Recovery starts when the rejection is observed. Traffic stays on the previous version, so these times do not measure patient downtime. Keep the fault drill separate from Dev data.

## EF-05D · Continuous Dev portal history

Follow [ADR 0079](../decisions/0079-component-release-evidence.md). A standalone process runs even when the operator laptop is offline. It reads public Web workflow data every three minutes and checks the three Dev portals and API roughly every 20 seconds. The two inputs can arrive in either order. They share no credentials. These records cannot approve a release.

### Install or upgrade

Use the verified Sydney Dev context. Build the [observer image](../../.github/workflows/release-observer.yml) from the reviewed main SHA and inspect the resulting ECR digest. Select that immutable image as `$IMAGE` in the private operator environment. The collector uses a separate command and identity. Leave the running admission observer and Kargo project alone.

```sh
kubectl apply -f infra/release-platform/collector-access.yaml
helm template release infra/release-platform -n careflow-dev-release --set-string collectorImage="$IMAGE" | kubectl apply -f -
kubectl -n careflow-dev-release rollout status deployment/release-collector
kubectl -n careflow-dev-release logs deployment/release-collector --tail=5
kubectl -n careflow-dev-release get configmap release-history -o jsonpath='{.data.history\.json}'
```

Inspect the rendered change before applying. Reapplying the access file leaves the collector-owned data field untouched. To pause collection scale only `release-collector` to zero. To roll back, render its last working digest. Do not delete the ConfigMap during rollback.

### Read and verify

Use a trusted full checkout with the existing private operator context and GitHub CLI. Fetch the same branches as EF-05C. Run `pnpm lab:devlake trace dev` for a new loopback snapshot or `pnpm lab:devlake trace-test dev` for an isolated test with automatic disposal. The lab independently replays the newest 15 pins from Git and Actions, checks each row and reads every panel back from Grafana. Refresh by importing a new snapshot. No cluster credentials enter Compose.

- **Runs.** Start with the latest completed main Web run and subsequent publications. Track up to 100 attempts including failures and cancellations. Inspect the latest 50 runs per poll, up to three pending attempts per pass, the latest 100 updated closed PRs and at most 100 jobs per attempt. A skipped build or failed run with no pin creates no deployment. A successful sibling in a failed matrix can still produce its own row.
- **Rows.** Keep 150 selected merges and 150 independent controller receipts. Check the exact merge step, branch, parent chain, candidate windows, API pin, source revision and image digest. Count retries once per pin. Only a successful owned pre-promotion analysis, matching Argo CD operation, current generation, stable traffic selector and ready pods on the expected digest can establish Healthy. A rejected analysis cannot count as Healthy.
- **Clocks.** Continuous traces split the final interval at AnalysisRun start and end at the Rollout Healthy transition. Argo CD and serving pods confirm that result separately. The historical EF-05C samples used polling bounds. Do not attribute the difference to a faster build.
- **Gaps.** Inspect `checkedAt`, `githubUnavailable`, `windowGap`, `unavailable` and each attempt's `gaps`. Missing metadata is retried with bounded backoff. Investigate persistent gaps against the workflow steps and candidate history. Restore access and repeat the read. The current version can recover on restart from retained controller conditions. A superseded version without evidence stays unobserved. Never substitute a job finish timestamp for a switch.

Run `pnpm release:rehearse` for the local success, rejection and recovery drill. Never inject a fault into Dev to test the collector.

## EF-05E · Shared release trace

On the tailnet open Dev Grafana and search for **CareFlow · Release trace** (UID `careflow-trace`). Filter by pin merge time in UTC. Each table covers the latest 150 matches. The chart compares the latest 30 confirmed releases. Click the PR, run and pin numbers to inspect source evidence. The one-minute refresh does not force a new collection.

### Enable after review

1. Test the reporter against disposable services. Build `docker build -f infra/release-observer/Dockerfile -t careflow-history:local .` then run `pnpm lab:devlake sync-test`. Check unknown to healthy transitions, repeated delivery, denied raw reads and recovery after restart.
2. Check RDS memory, CPU, free storage and connections. Apply only the reviewed operations plan. Generate separate random URL-safe passwords and an encryption secret in a trusted private session. Store `LAKE_HOST`, `DB_URL`, `ENCRYPTION_SECRET`, `TRACE_PASSWORD` and `REPORT_PASSWORD` in the empty DevLake secret. Use the dedicated owner in a PostgreSQL URL with `sslmode=verify-full` and `sslrootcert=/trust/global-bundle.pem`. Preserve the encryption secret across restarts. Never log connection strings.
3. Verify the database and roles are absent. Use a private psql session as database administrator with the three passwords supplied through the environment named in [bootstrap](../../infra/operations/devlake-bootstrap.sql). Run that script once. Verify the database, role limits and that the creator can neither inherit nor switch to the lake owner after revocation before continuing. Stop and inspect partial setup on failure.
4. Apply [reader access and ingress denial](../../infra/operations/devlake-access.yaml) first. Set the operator-managed `careflow-operations` Application's Helm `valuesObject.traceSyncImage` to the main observer image by ECR digest. Preserve operator values when reinstalling the root Application. Keep `traceDashboard` false. Wait for the ExternalSecret and both containers. The reporter retries while the schema is missing. Check that other pods cannot connect to port 8080.
5. As the lake owner in `careflow_lake` run [trace.sql](../../infra/local/devlake/trace.sql) then [grants](../../infra/operations/devlake-grants.sql) in one transaction. Check reporter counts against the collector. Enable `traceDashboard` with the same digest. Wait for Grafana to restart and verify both the existing delivery dashboard and all four trace queries.

### Operate and recover

Read `kubectl -n careflow logs deployment/careflow-devlake -c reporter --tail=5` alongside the collector timestamp. Every minute the reporter compares up to 150 buffered pins with SQL, tries up to 20 changed records and backs off to 15 minutes on failures. Missing evidence can improve. A confirmed deployment cannot regress. GitHub and webhook failures leave work pending. Investigate persistent deferrals before the buffer rolls over. No laptop or incoming network request runs this loop.

Check one authorized publication against the exact source SHA, three distinct pins, analysis outcome, live pods and one healthy row per portal. Inspect database growth and load after activation. To recover from pressure, disable the dashboard first, then clear the image override. With pruning off, explicitly scale the remaining DevLake deployment to zero once Argo stops managing it. Retain the secret, database, collector and ingress denial. To restore, reapply the working digest and verify catch-up before enabling the dashboard.

## EF-05F · API release evidence

The [collector](../../scripts/platform/release-history.mjs) checks the API workflow independently every six minutes when idle and at the next Web poll for an unmatched API image. Both feeds share the buffer and public GitHub quota. Inspect both cursors and the attempt gaps before treating totals as complete.

Follow the source PR to the main API workflow and the exact merged Dev pin. There is no Kargo candidate for API. Check the matching migration Job and pod, then the current generations, ready pods and digests for API, Worker, Relay and projection when enabled. In the trace the first interval ends at migration completion. The second ends at the later of Argo operation completion and the final Deployment availability timestamp. Concurrent workload times must never be added. A failed migration with matching operation evidence is blocked. Missing evidence stays unknown.

For an independent check run `pnpm lab:devlake trace-test dev` as above. Compare the controller evidence with [API pin #287](https://github.com/GeekEast/nestjs-101/pull/287) when retained. Do not substitute a new API release to fill historical gaps.

## EF-05G · Engineering metrics

Open **CareFlow · Engineering metrics** (UID `careflow-engineering`) on the private Grafana instance. Review collection health before reading the [six panels](../../infra/observe/engineering.json).

- Selection counts use pin merge time. Blocked percentage counts pins with a known rejection among known outcomes, including a successful retry of the same pin. Unknown pins stay visible. Lead time runs from the source merge to verified health, including manual delays. P95 needs 20 verified samples per component.
- Weekly UTC series use healthy time. The first and last buckets can be partial. Missing observations stay blank. A multi-portal publication contributes once per selected component.
- Blocked releases use failure time. Recovery ends at the first verified healthy retry or later selection of the same component. An open interval has no recovery time. A failed pre-traffic check cannot establish user impact. API readiness shows seconds after migration for each role.

## EF-05H · Retention and recovery

Upgrade the EF-05E database first. In one transaction as the lake owner reapply `trace.sql` and `devlake-grants.sql` from step 5. Do not repeat bootstrap. Preserve the collector buffer while updating its named read access and main image digest as above. Use the same digest for `traceSyncImage`, preserve `traceDashboard` and enable `engineeringMetrics`. Verify existing dashboards, the new panels, counts and the heartbeat after Grafana restarts.

- **Reporter stale** means no heartbeat in five minutes. Inspect reporter deferrals, database capacity and loopback DevLake availability. Restore the connection and check replay. **Collector stale** indicates a GitHub error or missing or old Web/API cursors (eight and twelve minutes respectively). Check cluster reads and public request limits. **Evidence gap** flags failed imports, unavailable resources, missing metadata or a missed window. **Pending** means a pin still lacks runtime evidence.
- Each reporting pass expires at most 100 selections older than 90 days. The [fixed operation](../../infra/operations/devlake-grants.sql) removes corresponding Dev webhook deployments and unreferenced PRs only. Older buffered pins cannot re-enter. Inspect the cumulative expired count and database load. The reporter has no direct delete grant.
- Run `pnpm release:rehearse` for actual local controller rejection and recovery. Rebuild the observer image and run `pnpm lab:devlake sync-test` for a disposable blocked pin, recovery attribution, stale status, retention, repeated delivery and restart. Never seed failures in Dev.
- For rollback disable `engineeringMetrics` and restore the previous reporter and collector digests. Keep the additive database changes. Recheck counts and use the operational release check while evidence is incomplete.
