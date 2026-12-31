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
    participant C as CareFlow gate
    participant R as Argo Rollouts
    G->>K: Patient candidate by Git revision and digest
    G->>A: API with failing migration
    K->>A: Wait for sync and health
    Note over A,K: Previous Patient continues serving
    G->>A: Forward repair
    A-->>K: Healthy and synced
    K-->>C: Promotion completed
    C->>C: Check candidate, revision, pods, migration and contract
    C->>G: Select the waiting Patient image once
    G->>A: Pinned Patient manifest
    A->>R: Evaluate the standby version
```

[Kargo](https://docs.kargo.io/user-guide/reference-docs/promotion-steps/argocd-wait) watches a candidate commit in the disposable Git repository. Its Stage only waits. Check the source revision, pinned API digest, completed migration and live API, relay and worker pods using the [same runtime checks as Dev](../../scripts/platform/dev-state.mjs). Read the candidate requirements and target contract from their pinned Git objects. Keep the current release if anything disagrees. Replaying an accepted candidate produces no second change. [Negative tests](../../scripts/platform/release-gate.test.mjs) cover stale, superseded and misdirected signals.

### A · Inspect permissions

The [chart settings](../../infra/local/kargo-values.yaml) disable the dashboard API, external hooks, project management, garbage collection, Rollouts integration and chart-wide role bindings. The harness provisions [one fixed namespace](../../infra/local/kargo-access.yaml). The controller can watch Argo CD Applications and reconcile its project. Keep that project free of external credentials. It can read Secrets there. Both accounts can read cluster-wide Kargo metadata. Admission can read namespaces and request access reviews.

The harness impersonates both service accounts with their groups. Expect denial for application and Argo CD Secrets, changes to Argo CD Applications, workload changes in CareFlow and creation of namespaces and cluster role bindings. A failed authorization query or a missing role stops the exercise. Inspect the bindings before continuing. Never give Kargo a GitHub token.

### B · Verify recovery

The [driver](../../scripts/platform/release-lab.mjs) replaces the controller Pod during the failed migration and again after success, before accepting the candidate. Look for two different replacements, the same Promotion UID and a single Git selection after a simulated lost acknowledgement. Only repeatable waits run in Kargo. The driver reads Git and the cluster again on replay. The failed migration must leave the previous portal usable. An errored or timed-out Promotion requires investigation and a fresh eligibility check.

### C · Check competing releases

Run `pnpm exec node --test scripts/platform/promotion-race.test.mjs scripts/platform/dev-promotion.test.mjs`. The temporary Git histories cover a burst of builds, peer pin changes, a same-target rollback, reverted source changes and a held Patient image. Simulated GitHub responses cover an expired confirmation during retry and recovery after an ambiguous merge.

Run `pnpm model:check`. The bounded [promotion model](../../formal/Promotion.tla) allows three successive builds, a competing peer merge, an API change, readiness changes and replay. Expect a clean reference run and four counterexamples when individually dropping the current build, parent, readiness and duplicate guards. The model checks safety only. It assumes an atomic protected merge and a fresh readiness observation. It does not prove queue fairness or a live health guarantee for the manual confirmation.

The trial has one synchronous local writer. It does not exercise a hosted queue, a private callback or a Dev installation. Keep [manual confirmation](dev-delivery.md#release-a-portal-that-needs-a-new-api) until the return path and protected merge races have been verified. Never wait for a deployment while holding a shared promotion lock.

## EF-03 · Check old and new consumers

- Run `pnpm api:diff origin/main` with Docker. The baseline is the PR base plus the deployed readers' recorded contracts. Data comes from Git objects. The existing [oasdiff](../../scripts/contracts.mjs) check keeps component references and shared parameters. Identical specifications skip the container.
- With the local Compose database running, run `pnpm exec tsc -b test` and `pnpm exec node --test test/dist/continuity.test.js`. The legacy inbox GET and paged search read the same revision. A stale write returns 409. Check access from the unrelated clinician. The suite also checks that rollback cannot discard saved history.
- After `pnpm storybook:build`, run `pnpm exec playwright test --grep "compatibility on HTTP|previous API keeps"`. Browser fixtures simulate an old server and error responses. Only a missing search or notification endpoint may choose the older reader. A rejected session or server failure must never trigger a downgrade. Support action search remains mandatory.

## EF-04 · Check the candidate before switching traffic

The [Patient exercise](../../scripts/platform/patient-rollout.mjs) renders the existing portal chart and converts only the disposable workload to [blue-green delivery](https://argo-rollouts.readthedocs.io/en/stable/features/bluegreen/). Argo Rollouts selects between two internal Services. A bounded AnalysisRun reads the Patient page, its JavaScript asset and API readiness through Nginx. Watch the active Service selector during the failed trial. The old replica must continue to serve, even when the candidate has a working HTML readiness probe but a missing bundle. Restore the last good desired state in local Git. Treat irreversible database changes as a forward repair.

Look for the successful migration repair, active Patient image, failed candidate analysis and reconciled rollback in the output. The harness deletes its named cluster, temporary Git server, registry and throwaway image tags on exit. As with the existing lab, locally built preflight images remain cached. After a host interruption, inspect `kind get clusters` and identify the exact name from that run before cleaning up. Never point these exercises at a shared cluster.
