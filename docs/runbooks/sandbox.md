# Sandbox operator checklist

This lab uses one disposable account, one operator, synthetic data and a proposed two-hour experiment window **including teardown**. Decide the actual window and spend limit before allocating resources. Account creation, apply, publishing, promotion and destruction are manual decisions. The lab has no unattended cleanup.

## Before opening an account

Run the following checks from the repository root. Use a clean checkout without a local backend override. The providers are mocked for tests. Initialization needs a public provider download.

```sh
terraform fmt -check -recursive infra
for root in bootstrap ci environments/dev environments/prod; do
  echo "$root"
  terraform -chdir="infra/$root" init -backend=false -lockfile=readonly
  terraform -chdir="infra/$root" validate
  if [ "$root" = bootstrap ] || [ "$root" = ci ]; then
    terraform -chdir="infra/$root" test
  else
    terraform -chdir="infra/$root" test -json -verbose | node scripts/platform/terraform-plan.mjs "${root##*/}"
  fi
done
pnpm cloud:security
pnpm cloud:check
pnpm cloud:rehearse
```

On Windows, put the verified tools on the user PATH. If Git for Windows provides OpenSSL, add its directory to this PowerShell session with `$env:Path += ";C:\Program Files\Git\mingw64\bin"`. Compare the versions with the [cloud workflow](../../.github/workflows/cloud.yml) and the [Terraform constraint](../../infra/environments/dev/main.tf). A full rehearsal creates a temporary kind cluster, local registry and private Git fixture. It never publishes to AWS.

## Switch the workload pool

For an existing cluster, perform this migration in a maintenance window. Pause rollouts. Keep the built-in `system` pool for the [default NodeClass](https://docs.aws.amazon.com/eks/latest/userguide/set-builtin-node-pools.html). The operator owns the [workload pool](../../infra/eks/workloads.yaml) outside the application chart. An empty cluster can then provision nodes before Argo CD starts.

1. Review both operator plans. Apply the approved CI role update first so later refreshes can describe VPC endpoints and prefix lists. The shared platform plan adds a regional S3 Gateway endpoint and removes only the built-in `general-purpose` pool from EKS. Reject unexpected changes. Keep endpoint creation outside the CI write role.
2. Check the selected Dev context and run the following **before** applying the platform plan. The temporary pod uses the running Web image with its entrypoint overridden. The selector forces a real capacity check on the new pool. Allow for temporary overlapping nodes.

```sh
kubectl --context "$CTX" apply -f infra/eks/workloads.yaml
kubectl --context "$CTX" wait --for=condition=Ready nodepool/careflow-workloads --timeout=3m
IMAGE=$(kubectl --context "$CTX" -n careflow get deployment careflow-web -o jsonpath='{.spec.template.spec.containers[0].image}')
kubectl --context "$CTX" -n careflow run pool-check --restart=Never --image="$IMAGE" \
  --overrides='{"spec":{"automountServiceAccountToken":false,"nodeSelector":{"karpenter.sh/nodepool":"careflow-workloads"}}}' \
  --command -- sleep 1800
kubectl --context "$CTX" -n careflow wait --for=condition=Ready pod/pool-check --timeout=5m
kubectl --context "$CTX" get nodes -L karpenter.sh/nodepool
```

3. Stop if the probe fails. Check NodeClaim conditions and leave the original pool enabled. Only after the new node is Ready, apply the approved platform plan. EKS drains the original nodes. Expect a possible gap for singleton proxies and reconnection for existing S3 requests. Verify that the S3 prefix list targets the available endpoint on every private route table and that the default routes still use NAT. Verify workload placement, replica readiness and private access to Web, API and Grafana.
4. Remove the temporary pod on success or failure with `kubectl --context "$CTX" -n careflow delete pod pool-check --ignore-not-found`. Check node events and NAT `BytesInFromDestination` during an idle window. To recover capacity, re-enable `general-purpose` through a separately approved plan and confirm scheduling before removing the custom pool. Removing the endpoint separately restores the NAT path for S3.

## Estimate before allocating

Run `pnpm cloud:estimate` offline. Compare two hours with twelve hours, then try `pnpm cloud:estimate --hours 4 --nodes 3 --nat-gb 5`. The last argument is total GB processed across the experiment. Use whole numbers and include teardown in the duration. The [model](../../scripts/platform/estimate.mjs) uses on-demand Sydney USD prices before credits and taxes. It rounds the subtotal to cents after adding the line items. It assumes two Linux m7i-flex.large nodes with 80 GB of gp3 each, one GB through NAT and 10,000 standard SQS requests per run. Auto Mode chooses the actual nodes. No capacity limit is enforced by this model.

The 2026-12-21 UTC snapshot comes from the [AWS Price List Query API](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/using-price-list-query-api.html). To refresh, filter on `regionCode=ap-southeast-2`, use on-demand USD dimensions and compare the usages below. Update the model and its regression totals together.

| Service codes | Rate dimensions |
|---|---|
| AmazonEKS, AmazonEC2 | Standard cluster, Auto Mode management, Linux shared tenancy with no preinstalled software, gp3, NAT hours and bytes |
| AmazonVPC, AmazonRDS | One in-use IPv4, Single-AZ PostgreSQL db.t4g.micro and 20 GB general purpose storage |
| AWSSecretsManager, AmazonECR, AmazonS3, AWSQueueService | One secret, one GB each of image and standard object storage, first paid standard request tier |

Storage and secret charges are prorated over 730 hours. Metering minimums, additional pulls, cross-AZ traffic, internet egress, CPU credits, backups, scanning, logs, other API calls and retained resources can increase the bill. Recheck the [AWS Pricing Calculator](https://calculator.aws/) before committing to a budget. Preserve the dated estimate privately. Do not count credits as a cost control.

| Charge | Inputs to estimate |
|---|---|
| EKS | One control plane, standard support hours, Auto Mode management charge plus EC2 nodes and their disks. Model more nodes during upgrades. |
| Network | One NAT gateway, attached public IPv4, processed GB, cross-AZ and outbound transfer. Include pulls for the application and Argo images. |
| RDS | Single-AZ PostgreSQL, instance hours, allocated storage, backup overage and managed password secret. |
| Workload | SQS sends, receives including empty polls and deletes. ECR image storage and scans. |
| Persistent setup | S3 versions and requests, alert configuration and any retained snapshots. These can outlive the cluster. |

Check both the intended session and the cost of a forgotten environment. Record the approved stop time and set an independent reminder **before** applying. Reserve time for EKS and NAT deletion. [Budgets](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html) can lag usage by hours. A threshold email cannot enforce a spending limit.

## Read-only project checks

Set `AWS_PROFILE` to a signed-in named profile and `TF_VAR_account_id` to the independently verified project ID in your shell. Confirm the selected Region under [AWS Settings](https://settings.aws.com/) > View all projects > Overview > Additional Info > Region. Review spend status under Billing. Use a clean shell without emulator endpoints. Keep identifiers, credentials and results out of version control.

| Command | How to interpret the result |
|---|---|
| `pnpm cloud:inventory` | Compare named and tagged CareFlow resources before and after the session. Shared GitHub OIDC and project-wide log group and WAF counts can include unrelated resources. Zero counts cannot rule out untagged resources or charges. Keep using the saved-VPC residue check below. |
| `pnpm cloud:doctor` | Checks local tools first. With a verified target it checks the plan, Region, service versions, quota ceilings, budget thresholds, state protections, OIDC trust and the presence of the publisher project secret. Expect a blocked result on a fresh project. |

Both commands stop on a project mismatch. Failed or incomplete reads produce a nonzero exit. `UNKNOWN` can indicate an absent resource, denied access or a transport error. Compare inventory counts before investigating permissions. Neither command repairs anything. The checks cannot prove quota headroom, actual write access, notification delivery, live backend access or successful workload startup.

AWS Budgets sometimes omits the threshold type from its notification list. In that case the doctor queries each ambiguous rule explicitly as a percentage and checks for an email subscription. The CLI returns only channel types. A denied lookup leaves the check unknown. A matching dollar amount alone cannot satisfy a percentage alert.

For the doctor, sign in to GitHub CLI with read access to this repository's Actions settings. Set `TF_VAR_github_subject` privately to the immutable `sub_claim_prefix` from `gh api repos/GeekEast/nestjs-101/actions/oidc/customization/sub --jq .sub_claim_prefix` followed by `:ref:refs/heads/main`. The budget and state checks depend on bootstrap. Publish checks depend on the [sandbox stack and Actions secrets](../cloud.md#promote-a-release). Review the results by phase. A passing check never authorizes an apply.

## After account approval only

1. Verify the caller, account, Sydney region, quotas, versions and administrator egress /32. Use temporary credentials. Store plans, state, email and account-specific inputs outside version control on encrypted storage. The bootstrap root has local state. Protect it separately. Do not initialize it against the bucket it creates.
2. Export `TF_VAR_account_id`, `TF_VAR_contact` and `TF_VAR_budget_usd` privately. The [bootstrap root](../../infra/bootstrap/main.tf) accepts a whole-dollar monthly budget in the lab range of USD 1-100. Review its plan before applying. It provisions account-wide actual cost alerts at 50% and 90%, plus a private versioned SSE-S3 state bucket protected against Terraform deletion. Verify alert delivery and bucket settings. Follow [S3 guidance](https://docs.aws.amazon.com/AmazonS3/latest/userguide/manage-versioning-examples.html) before the first write to a newly versioned bucket.
3. Use the [Dev initialization commands](../cloud.md#account-boundary) with the independently verified project ID and bootstrap bucket. The [root](../../infra/environments/dev/main.tf) already declares S3. Use the default workspace and verify `sandbox/terraform.tfstate`, encryption and [native lockfile permissions](https://developer.hashicorp.com/terraform/language/backend/s3). The doctor checks cached metadata in the default local Terraform data directory. Never copy a backend override or cached credentials into a new root.
4. Follow [the account procedure](../cloud.md#account-boundary). Check the plan for unexpected replacements. Save the VPC ID from the sandbox output for the inventory check. Verify GitHub OIDC, pod permissions, RDS TLS and real SQS redrive. Keep all access private. No public application endpoint is needed.
5. If database initialization fails, inspect the setup pod and temporary Secret by name only. Check role names and which runtime Secrets exist. A failed SQL transaction rolls back role creation. If SQL committed and only some Secrets were created, preserve existing credentials, stop workloads and reconcile grants and missing credentials explicitly. Do not rerun blind or overwrite working Secrets. The local drill covers the pre-commit failure only. The CA ConfigMap must also be reconciled before retrying the one-shot cloud bootstrap.

**Upgrading an existing checkout.** Preserve the original bucket and key. Leave old local metadata in place and initialize the new Dev directory with `-reconfigure`. If the prior backend was local, the state is missing unexpectedly or the project differs, stop and reconcile it first. Review the [address moves](../../infra/environments/dev/moved.tf) in a fresh plan. Never reuse a saved plan from before the refactor or move Dev state into Prod. Stop on unexpected replacement or deletion.

If setup loses the post-commit acknowledgement, the database outcome is unknown. Inspect role names and grants first. Never assume that missing Kubernetes Secrets imply a rolled-back transaction.

## Close the experiment

If the [public portal](public-dev.md) is enabled, retire its DNS, gateway and separately managed network resources before removing the cluster or VPC.

Follow [the teardown order](dev-delivery.md#promote-and-recover). Save the reviewed destroy plan privately and apply that exact plan. The sandbox DB skips its final snapshot. Confirm this is acceptable **before** destruction. No automatic destroy is configured.

Run `node scripts/platform/residue.mjs "$TF_VAR_account_id" "$SAVED_VPC_ID"` with read-only AWS permissions. [The inventory](../../scripts/platform/residue.mjs) checks the caller first, then reports counts for the expected names, VPC and tags. A nonzero exit requires investigation. Recheck after eventual consistency. A zero result cannot rule out untagged disks, other regions, retained snapshots or continuing charges. Review billing separately, including the intentionally retained bootstrap bucket, versions and budget. Never empty shared resources.
