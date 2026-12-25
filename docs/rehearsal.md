# Labs 10-15 · Before opening an AWS account

Use the synthetic clinic only. [Lab 9](cloud.md) proves the chart can run. These exercises ask what happens when a release, a dependency or a recovery procedure fails. Run one rehearsal at a time on an isolated development machine with Docker (Linux AMD64), Git, curl, OpenSSL, kubectl, kind and Helm. Use the [CI tool versions](../.github/workflows/cloud.yml). In Windows shells include Git's `usr/bin` directory for OpenSSL. Install the workspace first with `pnpm install --frozen-lockfile`.

`pnpm cloud:rehearse` runs the combined GitOps, telemetry, recovery and contention exercises. `pnpm cloud:security` and the Terraform plans are separate. No AWS login is needed. These labs download public images, schemas, advisories, the Argo manifest and the Terraform provider. Cache misses can add several minutes. Keep the regular SQL lab for fast application work.

```mermaid
flowchart LR
    Chart[Ephemeral Git repository] --> Argo[Argo CD Core]
    Images[Local registry] --> K
    Argo -->|PreSync| M[Migration Job]
    M -->|success| K[API, relay and worker]
    K --> P[Toxiproxy]
    P --> DB[(TLS PostgreSQL)]
    K --> Q[AWS Emulator SQS]
    Load[k6] --> K
    K -->|OTLP| T[Tempo]
    K -->|OTLP| S[Prometheus]
    T --> G[Grafana]
    S --> G
```

The [harness](../scripts/platform/kind.mjs) creates a random cluster with its own kubeconfig. It serves a synthetic Git repository and a registry over HTTP on the local Docker kind network. Other containers attached to that network can reach those fixtures. Only the chart and the lab image belong there. Never attach a production repository, image or credentials. Normal exits clean up the run's cluster, containers and scratch directory. After forced termination inspect the printed cluster name and Docker resources before removing **only** that run's objects. Never prune shared volumes.

## 10. GitOps

Run `pnpm cloud:gitops`. Inspect [the release renderer](../scripts/platform/release.mjs) and [the controller test](../scripts/platform/gitops.mjs). The test runs a checksum-verified Argo CD Core installation with an AppProject restricted to the temporary source and destination. A local registry serves two digests. The second image changes a label so the rollout has a real image change with no extra business code. The GitOps drill commits a revision and digest to the temporary repository and asks the ApplicationSet to refresh. The combined fault drills keep direct control of their isolated Application. See [Dev delivery](runbooks/dev-delivery.md) for the live flow.

1. Observe a successful PreSync migration and a booking reaching its timeline.
2. Scale the API to one replica. Argo restores the desired count.
3. Promote a chart with a missing migration executable. Local controller retries are disabled to make the failed hook visible. Check that the old digest still serves bookings.
4. Repair and promote, then break the startup probe on a new API pod. Verify both healthy replicas remain available and return to the first revision and digest. Probe after each change. The probe uses a fresh half-hour slot and retries only slot conflicts.

**Exercise**. Predict what would happen if the second migration dropped a column needed by the first image. The drill proves artifact rollback with compatible schemas. Destructive changes require a separate expand-and-contract plan. Direct Helm remains faster when debugging a template.

## 11. Observe a booking

`pnpm cloud:observe` starts the optional [Compose profile](../infra/observe/compose.yaml) and prints a loopback Grafana URL. After checking the dashboard and trace it stays up for ten minutes. Open Explore, select Tempo and query `{ name = "appointment.commit" }`. Follow the HTTP span and transaction to its publish and acknowledgement spans. These are siblings under the transaction because they resume the same durable trace context. A late retry can outlive trace retention.

The [instrumentation](../apps/api/src/cloud/telemetry.ts) sends OTLP directly to two local backends. The ordinary labs leave both endpoints unset. The dashboard reads measured durations, counts, lag and pool pressure. An absent counter may simply have no events. Relay replicas observe the same backlog, so use the maximum. The [data handling guide](engineering/observability.md) describes the allowed fields.

**Exercise**. Compare the age of a pending intent with the lag at the first inbox write. A healthy API can coexist with stale activity. Avoid deploying the local anonymous Grafana profile to AWS.

## 12. Infrastructure and image security

`pnpm cloud:security` scans tracked files with redacted Gitleaks, validates rendered Kubernetes objects with kubeconform, checks container restrictions and runs Trivy against infrastructure and the runtime image. The image gate fails on fixable high or critical vulnerabilities. kubeconform runs with networking disabled against the schemas tracked in `scripts/platform/kubernetes-schemas`. They are unmodified copies from [kubernetes-json-schema](https://github.com/yannh/kubernetes-json-schema) at commit `d1c4696e` under its [licence](third-party/kubernetes-json-schema.LICENSE.txt). A rendered kind or a Kubernetes version without a tracked schema fails the check. Copy the missing file from that repository. Review unpatched advisories separately. This checks the current working copy of tracked files, excluding history and untracked files. A new vulnerability database can change the result without a code change.

The Terraform files carry three scoped Trivy exceptions. The lab uses [default EKS envelope encryption](https://docs.aws.amazon.com/eks/latest/userguide/envelope-encryption.html), permits a single operator IPv4 /32 on the EKS control plane and uses SSE-S3 for versioned Terraform state. Revisit the decisions before widening access, changing the cluster version or adopting a customer-managed key policy.

**Exercise**. In a scratch change set the migration container to privileged. Confirm the guard fails, then restore the original chart. Never commit a real credential to test the scanner.

## 13. Availability and restore

Run `pnpm cloud:drills`. First the harness drops the SQL input and checks that no runtime credentials appear. An empty input can produce a successful client exit, so setup requires a database acknowledgement after commit. The harness then creates a deliberate role conflict, checks SQL rollback and setup cleanup, and retries in the same disposable database. Argo auto-sync is paused only during operator fault injection so its repairs cannot mask a stopped worker.

| Fault | Required evidence |
|---|---|
| Delete an API pod | A replacement rolls out and a new booking succeeds |
| Stop all workers | A booking commits, the missing receipt is visible and recovery drains the backlog |
| Disconnect SQS | A leased intent remains unsent and eventually reaches the inbox after service restoration |
| Interrupt the SQL proxy | Live returns 200, ready returns 503, then both return 200 |
| Add downstream delay and exceed pool size | Some requests time out with 503, recovery permits another booking |
| Restore a logical dump to a second database | Ordered row fingerprints agree for appointments, facts, receipts, outbox and audit |

**Exercise**. Compare the [faults](../scripts/platform/drills.mjs) with [the protocol model](../formal/delivery/README.md). The SQL transaction, UUID, lease fence and receipt invariant remain unchanged. The trace columns provide evidence only. A same-server dump cannot establish RDS point-in-time recovery or an availability objective.

## 14. Measure contention

Run `pnpm cloud:load smoke` first. The k6 pod targets only the synthetic API service. [Profiles](../infra/load/booking.js) use an isolated patient, unique slots for steady traffic and one disputed slot for the spike. Profiles can run in sequence with `pnpm cloud:load smoke load stress`. The smoke and soak profiles refresh both tokens per virtual user before expiry. The combined rehearsal runs smoke and spike. Load profiles also start the temporary dashboard.

| Argument | Question |
|---|---|
| `smoke` | Do registration, login and booking work? |
| `load` | What are latency and throughput over one minute at five virtual users? |
| `stress` | Where do errors begin as concurrency ramps to fifty? |
| `spike` | Do 1,000 attempts at up to fifty concurrent users create exactly one success and 999 conflicts? |
| `soak` | Does behavior degrade over thirty minutes at low concurrency? |

**Exercise**. Record the machine, profile, p95, throughput, errors and database waiters. Change one replica count and repeat. A spike checks contention with a shared authenticated patient. The SQL race tests also exercise different patients. Local timings cannot size EKS directly. A long soak is opt-in.

## 15. Prepare the sandbox

Follow the [pre-account checklist](runbooks/sandbox.md). Run mock plans for both roots and rehearse the inventory check with test doubles. Stop before any AWS command. The next lab requires an approved account, a budget and a teardown window.
