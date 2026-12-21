# Sandbox operator checklist

This lab uses one disposable account, one operator, synthetic data and a proposed two-hour experiment window **including teardown**. Decide the actual window and spend limit before allocating resources. Account creation, apply, publishing, promotion and destruction are manual decisions. The lab has no unattended cleanup.

## Before opening an account

Run the following checks from the repository root. Use a clean checkout without a local backend override. The providers are mocked for tests. Initialization needs a public provider download.

```sh
for root in bootstrap aws; do
  terraform -chdir="infra/$root" fmt -check
  terraform -chdir="infra/$root" init -backend=false -lockfile=readonly
  terraform -chdir="infra/$root" validate
  terraform -chdir="infra/$root" test
done
pnpm cloud:security
pnpm cloud:check
pnpm cloud:rehearse
```

In the [AWS Pricing Calculator](https://calculator.aws/) create a Sydney estimate. Preserve the estimate privately with the date, currency, assumptions, intended duration and an overnight scenario. Do not count credits as a cost control.

| Charge | Inputs to estimate |
|---|---|
| EKS | One control plane, standard support hours, Auto Mode management charge plus EC2 nodes and their disks. Model more nodes during upgrades. |
| Network | One NAT gateway, attached public IPv4, processed GB, cross-AZ and outbound transfer. Include pulls for the application and Argo images. |
| RDS | Single-AZ PostgreSQL, instance hours, allocated storage, backup overage and managed password secret. |
| Workload | SQS sends, receives including empty polls and deletes. ECR image storage and scans. |
| Persistent setup | S3 versions and requests, alert configuration and any retained snapshots. These can outlive the cluster. |

Check both the intended session and the cost of a forgotten environment. Record the approved stop time and set an independent reminder **before** applying. Reserve time for EKS and NAT deletion. [Budgets](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html) can lag usage by hours. A threshold email cannot enforce a spending limit.

## After account approval only

1. Verify the caller, account, Sydney region, quotas, versions and administrator egress /32. Use temporary credentials. Store plans, state, email and account-specific inputs outside version control on encrypted storage. The bootstrap root has local state. Protect it separately. Do not initialize it against the bucket it creates.
2. Export `TF_VAR_account_id`, `TF_VAR_contact` and `TF_VAR_budget_usd` privately. The [bootstrap root](../../infra/bootstrap/main.tf) accepts a whole-dollar monthly budget in the lab range of USD 1-100. Review its plan before applying. It provisions account-wide actual cost alerts at 50% and 90%, plus a private versioned SSE-S3 state bucket protected against Terraform deletion. Verify alert delivery and bucket settings. Follow [S3 guidance](https://docs.aws.amazon.com/AmazonS3/latest/userguide/manage-versioning-examples.html) before the first write to a newly versioned bucket.
3. For a fresh sandbox copy [the backend template](../../infra/aws/backend.tf.example) to `infra/aws/backend.local.tf`. Get the bucket name with `terraform -chdir=infra/bootstrap output -raw bucket`. Run `terraform -chdir=infra/aws init -reconfigure -lockfile=readonly -backend-config="bucket=$BUCKET"` with that output. Verify the state path and [native lockfile permissions](https://developer.hashicorp.com/terraform/language/backend/s3). If existing sandbox state is present, stop and plan an explicit migration before changing backends.
4. Follow [the account procedure](../cloud.md#account-boundary). Check the plan for unexpected replacements. Save the VPC ID from the sandbox output for the inventory check. Verify GitHub OIDC, pod permissions, RDS TLS and real SQS redrive. Keep all access private. No public application endpoint is needed.
5. If database initialization fails, inspect the setup pod and temporary Secret by name only. Check role names and which runtime Secrets exist. A failed SQL transaction rolls back role creation. If SQL committed and only some Secrets were created, preserve existing credentials, stop workloads and reconcile grants and missing credentials explicitly. Do not rerun blind or overwrite working Secrets. The local drill covers the pre-commit failure only. The CA ConfigMap must also be reconciled before retrying the one-shot cloud bootstrap.

## Close the experiment

Follow [the teardown order](../cloud.md#promote-a-release). Save the reviewed destroy plan privately and apply that exact plan. The sandbox DB skips its final snapshot. Confirm this is acceptable **before** destruction. No automatic destroy is configured.

Run `node scripts/platform/residue.mjs "$TF_VAR_account_id" "$SAVED_VPC_ID"` with read-only AWS permissions. [The inventory](../../scripts/platform/residue.mjs) checks the caller first, then reports counts for the expected names, VPC and tags. A nonzero exit requires investigation. Recheck after eventual consistency. A zero result cannot rule out untagged disks, other regions, retained snapshots or continuing charges. Review billing separately, including the intentionally retained bootstrap bucket, versions and budget. Never empty shared resources.
