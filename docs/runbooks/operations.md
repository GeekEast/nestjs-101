# Preview and operate CareFlow

## Preview a pull request

For an interactive URL on an approved owner branch, follow the [private preview runbook](private-previews.md).

[Cloud preflight](../../.github/workflows/cloud.yml) uses a fresh hosted runner for each PR revision that [can affect the preview](../engineering/testing.md#checks-selected-in-ci) and for every push to main. It installs the chart, books through the API and checks the patient timeline before and after upgrade and restart. It also opens the service on loopback, checks readiness and Swagger, then closes the tunnel and deletes the cluster. Terraform mock validation runs on a separate runner in parallel. The required `offline` job checks both results. Private publication also requires the successful rehearsal step from the same run attempt. A skipped rehearsal cannot authorize publication. If one job failed, rerun all jobs for fresh Preview evidence. The job summary persists with the workflow. If a runner is terminated, GitHub discards the VM. No cloud credentials, PR comments, database dumps or live review URL are needed.

Use the [local prerequisites](../cloud.md) and run `pnpm cloud:preview` from the revision under review. Open the printed Swagger URL, register a synthetic patient and request a token. Try a protected request without the token. The session lasts ten minutes locally. Use Ctrl+C to finish early. Avoid running untrusted PR code on a workstation with credentials.

## Connect Dev once

Start from the [Dev operator checklist](dev-delivery.md). Confirm the selected Region, billing, exact project, private kubeconfig and cluster ARN in `CTX`. Use an operator session outside CI. Keep shell tracing and SDK debug logs off. Verify the four bootstrap Secrets exist and the pinned application chart supports both operations flags. Do not rerun SQL bootstrap.

1. Initialize [operations](../../infra/operations/main.tf) with the same private backend bucket and project guards as Dev, under its own state key. Inspect the saved plan. Obtain approval before applying. Expect five empty containers, a reader role, its inline policy and a Pod Identity association. No credential values belong in Terraform. Check the recovery window before reusing a name.
2. Run the following from a reviewed checkout. The [seed command](../../scripts/platform/runtime-secrets.mjs) copies the current role-specific fields in memory and creates a random Grafana password. It only initializes empty entries. Stop other writers during migration. On retry it checks existing values and stops on drift. Never print or upload the returned values.

```bash
set -euo pipefail
export AWS_IGNORE_CONFIGURED_ENDPOINT_URLS=true
pnpm exec node scripts/platform/runtime-secrets.mjs seed "$CTX"
chart=$(awk '{print $2}' infra/operations/controller.sha256)
version=${chart#external-secrets-}
work=$(mktemp -d)
helm pull external-secrets --repo https://charts.external-secrets.io --version "${version%.tgz}" --destination "$work"
(cd "$work" && sha256sum -c -) < infra/operations/controller.sha256
helm install careflow-reader "$work/$chart" -n external-secrets --create-namespace --kube-context "$CTX" -f infra/operations/controller.yaml --wait
kubectl --context "$CTX" apply -f infra/environments/dev/operations.yaml
```

3. Wait for the operations Application and five ExternalSecrets to appear. Verify all five Ready conditions, the dashboard deployment and parity. Only then switch the application. The migration hook also needs the new Secret before sync. **First enrollment only.** For maintenance, [preserve the active rollout mode](dev-delivery.md#promote-and-recover), including any persistent workflows or permission projection. Do not rerun this migration.

```bash
kubectl --context "$CTX" -n careflow wait --for=condition=Ready externalsecret/careflow-{api,relay,worker,migrate,grafana} --timeout=180s
pnpm exec node scripts/platform/runtime-secrets.mjs verify "$CTX"
terraform -chdir=infra/environments/dev output -json sandbox | pnpm exec node scripts/platform/release.mjs --gitops --operations | kubectl --context "$CTX" apply -f -
```

4. Confirm both Applications are Synced and Healthy, check the migration and all four image digests. Run a synthetic booking and verify its timeline and trace. Keep the originals restricted during the recovery window. Retire them explicitly after accepting the migration. The parity command requires the originals and is for the initial transfer only.

## Private Dev payments

Keep Preview and CI on simulation. Dev uses Stripe Sandbox by default with the existing API Secret and the Tailscale patient origin. It never requires a publicly reachable webhook, a developer machine or Stripe access from Web.

1. Verify that the API, migration and Web support the configured payment provider with `pnpm dev:release`. Apply the additive due-time migration before enabling polling. Discover the current patient HTTPS origin with `pnpm dev:doctor --env dev`. Do not include the path.
2. In the dedicated Stripe Sandbox, issue a restricted test key with Checkout Sessions write permission. Use a private operator session to update the existing API entry in Secrets Manager. Preserve all existing fields. Add only `BILLING_MODE=stripe-sandbox`, `STRIPE_SECRET_KEY` (restricted test key) and `PATIENT_ORIGIN`. The cloud API also selects Stripe Sandbox when the mode is omitted and the restricted key is configured. The legacy Dev value `dual-sandbox` now selects Stripe alone. Keep the prior version available. Do not rerun initial seeding or compare to the retired bootstrap Secret. Do not put the key in Terraform, Git, logs, command arguments or CI.
3. Wait for the API ExternalSecret to refresh. Check the three fields privately, roll only the API deployment and verify both replicas and the existing login flow. In Billing, select **Pay now** and confirm the amount for a synthetic invoice. Verify that no provider selector appears. Follow the [test card guidance](product-acceptance.md#stripe-sandbox). On a reserved invoice, **Pay now** checks the existing attempt before resuming it. Verify **Paid** after a reload. No Stripe credentials are needed by the relay, worker, migration or Preview.
4. By default, every ten seconds each API replica claims up to four due sessions with a thirty-second retry interval. Only a verified terminal session changes the invoice. Open sessions remain reserved. A failed read is retried. Repeated verification warnings require checking outbound connectivity, sandbox access and matching session references. If no session was saved, use **Pay now** to retry creation with the original key. The browser only refreshes its local invoice list. The opt-in [durable workflow](durable-workflows.md) replaces per-replica timers with one periodic execution and retains the same SQL claims.
5. To rotate, replace the restricted key in the same sandbox, sync and roll before expiring the old key. To roll back, first reconcile or expire open sessions. Remove the three fields while retaining current unrelated credentials, sync and roll before deploying an older API. Keep the additive migration. Never reset a reservation to simulate a payment.

## Sandbox refund recovery

The Checkout Sessions grant above covers payments. For [manager-approved refunds](../decisions/0071-continuity.md#provider-boundary), verify the separately approved restricted **test** key can also list, retrieve and create refunds (Charges and Refunds write). Preserve both grants during rotation. Stop on missing permissions and request approval before expanding access. Never switch to Live or use simulation to close a provider invoice.

1. Check [both Temporal clocks](durable-workflows.md#rolling-out-independent-settlement). In an approved synthetic exercise, pay one test invoice. Have reception request review. Verify reception cannot refund. A clinic manager confirms the full amount once in Support. Only matched provider success closes the review and moves the amount from collected to refunded in the Sydney visit month.
2. In **CareFlow delivery**, check **Open sandbox refunds** and **Oldest open refund since original request**. Each API reports the same aggregate counts and ages so the panels take the maximum across replicas. Queued includes claimed orders. Pending means the provider has yet to confirm a final outcome. Allow two minutes for a lost lease before investigating a stalled scan. Check worker health, database access and provider availability.
3. For an exception, verify the existing test payment and refund privately. Resolve connectivity or permission failures first. A manager can retry the existing order. Retry retains its original identity and looks for an existing refund before any create. At 23 hours the system only reconciles existing refunds. Escalate an absent, conflicting or terminally failed refund to the operator. Never clear the order, edit its lease manually or issue a parallel provider refund.
4. The [Prometheus rules](../../infra/observe/refunds.yaml) flag exceptions lasting a minute, a queued or pending age above five minutes sustained for two minutes, and missing refund samples for three minutes while durable notification samples remain available (one more minute before firing). Check **Sandbox refund alerts** in Grafana. No external receiver is configured. A complete exporter outage requires a separate health check. Treat missing series as unknown. Do not put patient, order, payment or provider identifiers in alerts.

Run `promtool test rules infra/observe/tests/refunds.yaml` from the repository root to replay synthetic alert and recovery cases with the Prometheus build in the [observation lab](../../infra/observe/compose.yaml).

## Investigate delivery

For stable HTTPS names across rollouts, see [optional Tailscale access](tailscale.md). Keep the local port-forward available for diagnosis.

Forward `kubectl --context "$CTX" -n careflow port-forward --address=127.0.0.1 service/grafana 3000:3000`. Open [CareFlow delivery](http://127.0.0.1:3000/d/careflow) and sign in as admin using the private Grafana entry. Anonymous access is disabled. Prometheus and Tempo trust the cluster network. Never expose them externally. Use synthetic data only.

Find a successful booking in the structured API log by request ID. Search its trace ID in Tempo for HTTP, appointment commit, SQS send and inbox acknowledgement. Compare outbox age with projection lag and DB pool waits. A rising outbox age suggests checking the relay first. If it drains but projection lag rises, check the consumer and [DLQ](delivery.md). Missing samples can mean exporter or database failure. These short-lived stores target two hours and use bounded emptyDir volumes. Restart loses history. Logs stay on pods.

## Recover and clean up

A failed refresh retains the last synced Secret. Check Pod Identity, store conditions and the source version. Deleting an ExternalSecret can garbage collect its owned target. Keep automatic pruning disabled. Deployment env values only change on pod creation. For a deliberate rotation coordinate the database login or JWT/session impact first, wait for the sync and perform a controlled rollout. Do not seed again to rotate. A Grafana pod starts with a fresh local database.

Before rotation, if cutover fails, render the same ApplicationSet without `--operations` to return to the original Secrets and disable the exporters. Check the rollout. After rotation recover a known compatible source version first. Revert operations manifests through a PR. Avoid rolling back SQL changes.

At manual teardown remove the workload ApplicationSet and app first, then the operations Application and namespaced resources. Uninstall the reader in its own namespace. Keep shared CRDs unless ownership is verified. Review and approve the operations destroy plan before deleting the cluster. Secret names remain reserved during recovery. Continue the [Dev teardown](dev-delivery.md#promote-and-recover).
