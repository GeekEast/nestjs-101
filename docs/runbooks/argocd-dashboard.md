# Private Dev Argo CD dashboard

## Inspect a release

Connect to Tailscale and run `pnpm dev:links --env dev`. Open **Argo CD** at `/applications` on the assigned `careflow-dev-argocd` HTTPS host. Verify the browser certificate. On the enrolled Windows profile, run `pnpm exec node scripts/platform/argocd-viewer.mjs copy`, sign in as `viewer` and clear the clipboard. The session lasts one hour. The Grafana login stays separate.

Open **careflow** for the API, migration, worker and relay or **careflow-patient**, **careflow-clinician** or **careflow-support** for the corresponding portal. Check sync, health, target revision and the resource tree. A synced revision alone does not establish what each pod runs. Compare with `pnpm dev:release` and use [Grafana](operations.md#investigate-delivery) for telemetry. Follow [Dev delivery](dev-delivery.md) to change a release.

## Enroll once

Start from reviewed main, the [existing Core installation](dev-delivery.md#install-the-application-controller-once) and the [owner-only Tailscale grant](tailscale.md#tailnet-prerequisites). Confirm billing, node capacity and the selected Region. Check both the server digest against Core and the proxy tag against Grafana. Confirm no other policy grants ingress to the server. There is no public listener, Funnel, Kubernetes API proxy or CI credential.

Use Windows, Docker, Git for Windows and the same private kubeconfig for every command. Set `CAREFLOW_KUBE_CONTEXT` to the exact sandbox ARN in the operator shell. Confirm the project and context independently. Inspect existing projects, RBAC, identities and Secret **key names only**. Stop on an existing server, default project, non-empty auth configuration or other installation. Never force conflicts or apply the whole directory in one operation.

```powershell
$ctx = $env:CAREFLOW_KUBE_CONTEXT
if ($ctx -notmatch '^arn:aws:eks:ap-southeast-2:\d{12}:cluster/careflow-sandbox$') { throw 'Check sandbox context' }
kubectl --context $ctx apply --server-side --dry-run=server --field-manager=careflow-dashboard -f infra/argocd-dashboard
kubectl --context $ctx apply --server-side --field-manager=careflow-dashboard -f infra/argocd-dashboard/access.yaml
```

Confirm the default project has no destinations or sources, admin and anonymous login are disabled and the Core exclusions remain. The [operator helper](../../scripts/platform/argocd-viewer.mjs) creates an internal self-signed certificate and seeds only an empty Core Secret. The password is random and stored locally with Windows current-user encryption in ignored `.local/argocd-viewer.dpapi`. Only its bcrypt hash, modification time and an independent signing key go to `argocd-secret`. No CI or application needs them. Stop on any failure and inspect which steps completed before retrying.

```powershell
pnpm exec node scripts/platform/argocd-viewer.mjs tls
pnpm exec node scripts/platform/argocd-viewer.mjs seed
kubectl --context $ctx apply --server-side --field-manager=careflow-dashboard -f infra/argocd-dashboard/server.yaml
kubectl --context $ctx -n argocd rollout status deployment/argocd-server --timeout=180s
```

Check that the server has no application writes, no permissions to create projects and no access to application namespace Secrets. Confirm network policy enforcement, a ClusterIP service and no admin bootstrap Secret. Then enroll the proxy.

```powershell
kubectl --context $ctx apply --server-side --field-manager=careflow-dashboard -f infra/argocd-dashboard/ingress.yaml
pnpm dev:doctor
```

Wait for the private device and certificate. Check an anonymous request to `/api/v1/applications` fails, then test the UI and compare all applications with the controller. Use the authenticated `/api/v1/account/can-i` endpoint to verify reads and refusals for sync, deletion, mutation, logs, exec and unrelated projects. Never trigger a sync to test permissions. Confirm Grafana and the application endpoints still work.

## Recovery and removal

- For ingress trouble, check operator events and proxy labels. An operator can forward `kubectl --context $ctx -n argocd port-forward --address=127.0.0.1 service/argocd-server 8443:8080`. Verify the internal TLS certificate against the cluster certificate before using localhost. Keep Kubernetes and CLI checks available during outages.
- For revocation, delete just `infra/argocd-dashboard/ingress.yaml` with the verified context, wait for the proxy to disappear and scale `deployment/argocd-server` to zero. Other routes share the tag. Leave Core and application projects running.
- Renew the internal certificate before one year. With the server stopped, remove only its dedicated `argocd-server-tls` Secret and repeat the TLS step. For a lost Windows profile or password rotation, stop the server and verify the Core Secret still has only the three seeded fields. Remove only those fields under operator review, retire the old encrypted file and repeat the seed step. This invalidates old sessions. If a seed failed after local encryption, confirm the cluster Secret is still empty before retiring the unused file.
- To retire the dashboard permanently after revocation, delete the resources in `server.yaml` and the dedicated TLS Secret. Retire viewer credentials and grants. Keep the restrictive default project and disabled admin setting. Never delete `access.yaml` as a unit because it also references Core ConfigMaps. See [ADR 0046](../decisions/0046-private-argocd-dashboard.md).
