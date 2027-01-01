# Lab 9 · A modular monolith on Kubernetes

See [PR previews and Dev operations](runbooks/operations.md) for interactive rehearsal, secret synchronization and private telemetry.

One application owns every business transaction. A process role selects what to run from the same image. The [decision](decisions/0009-cloud-monolith.md) explains why asynchronous activity is the only queue boundary. Use synthetic data throughout.

```mermaid
flowchart LR
  Main[Reviewed main commit] -->|OIDC publish| ECR
  ECR -->|Promotion PR| Git
  Git[Git revision and reviewed digest] --> Argo[Argo CD]
  Argo -->|PreSync| Job[Migration]
  Argo -->|Sync| Pods[API / relay / worker]
  ECR -->|same image| Job
  ECR -->|same image| Pods
  Job --> RDS[(PostgreSQL)]
  Pods --> RDS
  Pods --> Q[SQS Standard]
  Q --> DLQ
```

## Run locally without an AWS account

Install Docker with Linux AMD64 support, OpenSSL, kubectl, kind and Helm 3 on PATH. From the repo root run

```sh
pnpm install --frozen-lockfile
pnpm cloud:check
for env in dev prod; do
  terraform -chdir="infra/environments/$env" init -backend=false -lockfile=readonly
  terraform -chdir="infra/environments/$env" validate
  terraform -chdir="infra/environments/$env" test -json -verbose | node scripts/platform/terraform-plan.mjs "$env"
done
```

See [Environment parity](decisions/0010-environment-parity.md) for the Dev and Prod sizing profiles. Only Dev has a live runbook. The Prod checks use a mock provider and the same Helm chart.

The [harness](../scripts/platform/kind.mjs) uses a temporary kubeconfig and cluster. It starts PostgreSQL and AWS Emulator, creates four restricted SQL logins, loads the non-root image and runs the [chart](../infra/chart/Chart.yaml). Two replicas per role exercise shared credentials and relay claims. A synthetic booking must reach its patient's timeline. The harness upgrades the chart, reruns migrations, restarts API pods and removes the test cluster. The [preflight workflow](../.github/workflows/cloud.yml) runs these checks without AWS credentials. Mock plans verify configuration only.

**Exercise**. Compare [the lease test](../test/cloud.test.ts) to [the worker crash](../test/system.test.ts). Predict which relays can set `sent_at` after a stalled send, then explain why the worker still deduplicates. Run `pnpm model:check delivery`. For the API compare `/health/live` with `/health/ready` during a missing schema and SIGTERM. Queue availability must never gate bookings.

## Local AWS testing

Use [AWS Emulator in Docker](https://docs.aws.amazon.com/emulator/latest/userguide/getting-started-docker.html) for AWS SDK calls in local development and CI. Today the application calls only SQS. Keep real PostgreSQL for SQL transactions, kind for Kubernetes and mock plans for Terraform. Add another emulated service only when an application path needs it. Check [service fidelity](https://docs.aws.amazon.com/emulator/latest/userguide/fidelity.html) with a focused integration test before relying on a new operation.

- Run `pnpm infra` and `pnpm test:system`. The [client](../test/delivery.ts) uses the Docker CLI to read the current emulator credentials and certificate into memory. Requests are signed and pinned to the loopback HTTPS endpoint. No host AWS profile, real credentials or global TLS overrides are required.
- The [image](../infra/local/emulator/Dockerfile) pins its base and RPM checksum, runs as a non-root user and disables telemetry. Compose exposes only `127.0.0.1:9297`. The emulator keeps resources in memory and issues new credentials on restart. Each test creates and removes its own queues.
- The disposable kind cluster loads its own image, creates source and dead-letter queues with signed requests and gives only the two background roles the local keys and CA. The emulator certificate covers `localhost`, so the local SDK uses that TLS server name when connecting to the internal `sqs` Service. Cloud deployments use normal AWS endpoints, trust and Pod Identity.
- The [release rehearsal](runbooks/release-rehearsal.md#d--verify-private-feedback) also exercises Systems Manager Parameter Store in that disposable emulator. Only the release harness calls it, using signed `PutParameter` and `GetParameter` requests on the emulator Pod's loopback interface. The lab shares ephemeral credentials and cannot establish cloud IAM isolation.
- The system test gives an unknown fact two attempts before redrive. The kind smoke test uses three and the AWS sandbox uses five. The shorter local visibility timeouts keep failure exercises fast.

[Emulator limitations](https://docs.aws.amazon.com/emulator/latest/userguide/what-is-service.html) include incomplete IAM enforcement. Verify IAM, Pod Identity, real SQS behavior, private networking and RDS TLS in the approved AWS sandbox.

Continue with [labs 10-15](rehearsal.md) for live Argo CD reconciliation, telemetry, failure injection, security gates, load and the sandbox checklist.

Run `pnpm cloud:estimate` for an offline comparison of a short session and an overnight run. The [operator checklist](runbooks/sandbox.md#read-only-project-checks) covers the separate, read-only `pnpm cloud:doctor` and `pnpm cloud:inventory` commands. Keep live credentials out of local drills and offline CI.

## Account boundary

Stop here until a disposable AWS account, a budget alert and a teardown window are approved. EKS, Auto Mode nodes, RDS, NAT, IPv4, network transfer and storage can incur charges. The [Dev Terraform root](../infra/environments/dev/main.tf) targets Sydney by default, two private subnets, one NAT, single-instance encrypted PostgreSQL, one ECR repository, SQS plus DLQ and EKS Pod Identity. The API is ClusterIP only. One NAT and a single database are lab compromises. No public app ingress, production monitoring, multi-region recovery or compliance controls are implied.

1. Complete the [sandbox checklist](runbooks/sandbox.md) including account verification, monthly alerts, remote state and the teardown deadline. Sign in with temporary admin access in the disposable account. Check `aws sts get-caller-identity`, regional quotas and supported EKS and RDS versions. Keep state, plans, kubeconfig and generated release manifests private. Local state needs an encrypted workstation and one operator. Use a locked encrypted remote backend before collaborating.
2. Supply `TF_VAR_admin_cidr` as your public egress IPv4 /32. Set `TF_VAR_github_subject` to the exact [GitHub OIDC subject](https://docs.github.com/en/actions/reference/security/oidc) for this repository on main. Check whether immutable IDs are enabled. Reuse an existing provider with `TF_VAR_github_provider_arn`. Inspect IAM trust, grants, network ranges, endpoint access and deletion policy before applying.
3. Use a dedicated kubeconfig outside the repo. The following Bash commands create billable resources. Review the plan first.

```sh
BUCKET=$(terraform -chdir=infra/bootstrap output -raw bucket)
terraform -chdir=infra/environments/dev init -reconfigure -lockfile=readonly \
  -backend-config="bucket=$BUCKET" -backend-config="allowed_account_ids=[\"$TF_VAR_account_id\"]"
terraform -chdir=infra/environments/dev plan -out=sandbox.tfplan
```

Stop and review the plan. Proceed only after separate approval for its cost, scope and teardown window.

These commands assume a fresh cluster. For an existing cluster with the built-in general-purpose pool, [stage the workload pool first](runbooks/sandbox.md#switch-the-workload-pool). Removing that pool drains its nodes.

```sh
terraform -chdir=infra/environments/dev apply sandbox.tfplan
terraform -chdir=infra/environments/dev output -json sandbox
export KUBECONFIG="$(mktemp -d)/config"
REGION=$(terraform -chdir=infra/environments/dev output -json sandbox | jq -r .region)
aws eks update-kubeconfig --region "$REGION" --name careflow-sandbox
CTX=$(kubectl config current-context)
kubectl --context "$CTX" apply -f infra/eks/workloads.yaml
kubectl --context "$CTX" wait --for=condition=Ready nodepool/careflow-workloads --timeout=3m
kubectl --context "$CTX" create namespace careflow
terraform -chdir=infra/environments/dev output -json sandbox | node scripts/platform/bootstrap.mjs "$CTX"
```

[Bootstrap](../scripts/platform/bootstrap.mjs) runs once on a fresh DB. It verifies the cluster ARN against the account and region, fetches the [RDS trust bundle](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html), uses a temporary admin Secret and client pod, then removes both. It creates `careflow-api`, `careflow-relay`, `careflow-worker` and `careflow-migrate` Secrets. Restrict namespace access. A failed bootstrap requires checking temporary objects, roles and Secrets for partial creation before recovery. No automatic rotation. The migration job grants table permissions. Only relay and worker get queue permissions. Never use the timeline lab against this database.

## Promote a release

Follow [Dev delivery](runbooks/dev-delivery.md) to configure the protected Terraform jobs, bootstrap Argo CD Core and promote through a release PR. The [decision](decisions/0011-dev-delivery.md) explains why the application and release pins live in one repository. Review both pins before merging. The cluster pulls the approved release. No per-release kubectl write is needed.

```sh
kubectl --context "$CTX" -n argocd get applicationset careflow-dev
kubectl --context "$CTX" -n argocd get application careflow
kubectl --context "$CTX" -n careflow get jobs,pods
kubectl --context "$CTX" -n careflow port-forward svc/careflow-api 3100:3100
```

Argo CD maps [Helm hooks](https://argo-cd.readthedocs.io/en/stable/user-guide/helm/) to PreSync. Use full syncs. Check migration success and readiness before exercising Swagger on localhost with a synthetic bearer token. Secure session cookies require HTTPS. Inspect [delivery](runbooks/delivery.md), test a duplicate and verify backlog recovery before relying on real SQS. Mock tests cannot validate IAM, Pod Identity, RDS TLS or AWS delivery.

**Rollback**. Reapply the previous reviewed Git revision and digest together. Only additive migrations are safe during overlap. Repair incompatible schemas forward. Auto-prune is off. Review obsolete resources manually.

**Teardown**. Follow the [controller and CI teardown order](runbooks/dev-delivery.md#promote-and-recover) before destroying infrastructure. Empty the sandbox ECR repository explicitly. Inspect `terraform -chdir=infra/environments/dev plan -destroy` and save a destroy plan for explicit review and application as described in [the checklist](runbooks/sandbox.md). The disposable database skips a final snapshot. Confirm node, NAT, volume, queue and ECR cleanup and check billing.
