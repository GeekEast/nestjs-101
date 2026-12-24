# Preview and operate CareFlow

## Preview a pull request

For an interactive URL on an approved owner branch, follow the [private preview runbook](private-previews.md).

[Cloud preflight](../../.github/workflows/cloud.yml) uses a fresh hosted runner for each PR revision that [can affect the preview](../engineering/testing.md#checks-selected-in-ci) and for every push to main. It installs the chart, books through the API and checks the patient timeline before and after upgrade and restart. It also opens the service on loopback, checks readiness and Swagger, then closes the tunnel and deletes the cluster. The job summary persists with the workflow. If a runner is terminated, GitHub discards the VM. No cloud credentials, PR comments, database dumps or live review URL are needed.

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

3. Wait for the operations Application and five ExternalSecrets to appear. Verify all five Ready conditions, the dashboard deployment and parity. Only then switch the application. The migration hook also needs the new Secret before sync.

```bash
kubectl --context "$CTX" -n careflow wait --for=condition=Ready externalsecret/careflow-{api,relay,worker,migrate,grafana} --timeout=180s
pnpm exec node scripts/platform/runtime-secrets.mjs verify "$CTX"
terraform -chdir=infra/environments/dev output -json sandbox | pnpm exec node scripts/platform/release.mjs --gitops --operations | kubectl --context "$CTX" apply -f -
```

4. Confirm both Applications are Synced and Healthy, check the migration and all four image digests. Run a synthetic booking and verify its timeline and trace. Keep the originals restricted during the recovery window. Retire them explicitly after accepting the migration. The parity command requires the originals and is for the initial transfer only.

## Investigate delivery

For stable HTTPS names across rollouts, see [optional Tailscale access](tailscale.md). Keep the local port-forward available for diagnosis.

Forward `kubectl --context "$CTX" -n careflow port-forward --address=127.0.0.1 service/grafana 3000:3000`. Open [CareFlow delivery](http://127.0.0.1:3000/d/careflow) and sign in as admin using the private Grafana entry. Anonymous access is disabled. Prometheus and Tempo trust the cluster network. Never expose them externally. Use synthetic data only.

Find a successful booking in the structured API log by request ID. Search its trace ID in Tempo for HTTP, appointment commit, SQS send and inbox acknowledgement. Compare outbox age with projection lag and DB pool waits. A rising outbox age suggests checking the relay first. If it drains but projection lag rises, check the consumer and [DLQ](delivery.md). Missing samples can mean exporter or database failure. These short-lived stores target two hours and use bounded emptyDir volumes. Restart loses history. Logs stay on pods.

## Recover and clean up

A failed refresh retains the last synced Secret. Check Pod Identity, store conditions and the source version. Deleting an ExternalSecret can garbage collect its owned target. Keep automatic pruning disabled. Deployment env values only change on pod creation. For a deliberate rotation coordinate the database login or JWT/session impact first, wait for the sync and perform a controlled rollout. Do not seed again to rotate. A Grafana pod starts with a fresh local database.

Before rotation, if cutover fails, render the same ApplicationSet without `--operations` to return to the original Secrets and disable the exporters. Check the rollout. After rotation recover a known compatible source version first. Revert operations manifests through a PR. Avoid rolling back SQL changes.

At manual teardown remove the workload ApplicationSet and app first, then the operations Application and namespaced resources. Uninstall the reader in its own namespace. Keep shared CRDs unless ownership is verified. Review and approve the operations destroy plan before deleting the cluster. Secret names remain reserved during recovery. Continue the [Dev teardown](dev-delivery.md#promote-and-recover).
