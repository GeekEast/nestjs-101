# Dev media platform

[ADR 0038](../decisions/0038-media-pool.md) separates infrastructure from activation. The default bootstrap routes no Dev calls. Use synthetic data only. Install OpenSSL alongside Helm for the ephemeral certificate checks.

## Before provisioning

Run from the repository root with the pinned tools. The first group needs no cloud credentials.

```sh
terraform -chdir=infra/media init -backend=false -lockfile=readonly
terraform -chdir=infra/media validate
terraform -chdir=infra/media test
pnpm exec node scripts/platform/media-check.mjs
```

For operator-only server validation, use the existing private Dev discovery configuration, then run the following command.

```sh
pnpm exec node scripts/platform/media-check.mjs --eks
```

This submits ten synthetic objects with server dry-run and strict validation. The namespace is never created. Services and the zero-replica Deployment are checked in default. This cannot verify the future namespace policy, IAM, controller reconciliation, capacity, image pulls, private signalling or media. Do not apply synthetic output.

## After separate infrastructure approval

1. Follow the [sandbox checklist](sandbox.md). Verify the project and Region, private cluster subnets and NAT routes. Review the existing cluster security group and check for naming collisions. Use the operator identity. CI only runs mocks for this root.
2. Initialize the separate locked state with the private bucket. Save a private plan. Review every change, especially the cluster group ingress for API and DNS from the media group. Reject changes to existing node pools or public ingress. Apply only an explicitly approved saved plan.
3. After the chart revision reaches main, render the bootstrap to a private location and inspect both Argo projects and applications. Review the diff against the verified Dev context before applying. The namespace permits host networking and audits against restricted policy. Do not grant other deployers access.

```sh
terraform -chdir=infra/media init -reconfigure -lockfile=readonly -backend-config="bucket=$BUCKET"
terraform -chdir=infra/media plan -out="$PRIVATE/media.tfplan"
# Stop for plan review and approval. After approved apply, render the bootstrap.
terraform -chdir=infra/media output -json platform | pnpm exec node scripts/platform/media.mjs > "$PRIVATE/media.yaml"
kubectl --context "$CTX" diff -f "$PRIVATE/media.yaml"
```

After approved bootstrap, check both applications in argocd, NodeClass and NodePool Ready conditions, and zero desired replicas in careflow-media. There should be no media NodeClaims. Re-render the bootstrap after a subnet, role or security group change. Never commit private outputs.

## Private transport

The base bootstrap keeps both proxies off. Keep the Deployment at zero for the transport test. Use a reviewed main revision with the existing namespace, the current media state and both Argo projects. Run `pnpm exec node scripts/platform/media-check.mjs --eks-transport` for server admission only. Verify the [operator prerequisites](tailscale.md). Apply only the approved Terraform plan with the three cluster-sourced media rules in [ADR 0038](../decisions/0038-media-pool.md#private-transport-experiment).

Before enabling the proxies, merge the following entries into the existing private tailnet policy. Substitute the intended owner privately. Check additive grants and ACLs. Preserve owner-only TCP 443 on `tag:careflow-dev`. Do not give the whole Dev tag access to ICE ports.

```json
{
  "tagOwners": { "tag:careflow-dev-ice": ["tag:careflow-dev-operator"] },
  "grants": [
    { "src": ["owner@example.com"], "dst": ["tag:careflow-dev-ice"], "ip": ["tcp:7881", "udp:7882"] }
  ]
}
```

Render with the explicit option on every bootstrap refresh while the proxies are required. Review the diff and use the original field manager. Never force ownership.

```sh
terraform -chdir=infra/media output -json platform | pnpm exec node scripts/platform/media.mjs --private-transport > "$PRIVATE/transport.yaml"
kubectl --context "$CTX" diff --server-side --field-manager=careflow-media-bootstrap -f "$PRIVATE/transport.yaml"
# After approval
kubectl --context "$CTX" apply --server-side --field-manager=careflow-media-bootstrap -f "$PRIVATE/transport.yaml"
kubectl --context "$CTX" -n careflow-media get ingress,services
```

Confirm both applications are synced. Resolve the assigned tailnet addresses privately. While there is no LiveKit Pod, an approved short-lived diagnostic Pod can use the same selector and named ports with no credentials. Require unique synthetic round trips from an enrolled device to `careflow-dev-ice` on TCP 7881 and UDP 7882 and a trusted WebSocket upgrade to `careflow-dev-rtc` on `/rtc`. Check unrelated paths cannot reach the listener. Remove the probe and check NodeClaim reclamation. Without a backend the proxies alone cannot pass a round trip. These checks do not establish WebRTC quality.

To withdraw access, revoke the dedicated ICE grant, remove the Ingress from desired state and explicitly delete it after disabling reconciliation for that resource. The project does not auto-prune. Confirm the ICE annotations are gone and both proxies are retired before removing tag ownership. Review reversal of the security group rules separately.

## LiveKit activation

Perform this private experiment only after approval of the plan, node costs and credential changes. Check the selected Region and verify both Dev promotions, including the API trust projection and Web signalling policy. Keep the operator context, temporary manifests and verified ICE IP outside Git. Use an authenticated Dev profile with endpoint overrides disabled. Do not enable shell tracing.

1. Require zero replicas, no pending room closures and a verified operator-owned RTC Ingress. Match both proxy names and tags to the online peers and set `ICE` to the current IPv4 of the dedicated ICE proxy. Recheck it after proxy replacement.
2. Run the following from the workspace root. The first command seeds the empty media container once. It creates or verifies an exact media Secret without changing the API. Never overwrite an unexpected Secret.

```sh
export AWS_IGNORE_CONFIGURED_ENDPOINT_URLS=true
pnpm exec node scripts/platform/media-credentials.mjs prepare "$CTX"
terraform -chdir=infra/media output -json platform | pnpm exec node scripts/platform/media.mjs --private-transport --activate "$ICE" > "$PRIVATE/active.yaml"
kubectl --context "$CTX" diff --server-side --field-manager=careflow-media-bootstrap -f "$PRIVATE/active.yaml"
```

3. Review the diff for exactly one server and the expected address. Apply the reviewed bootstrap with the same field manager. Wait for Argo sync, two ready containers and one endpoint per Service. Verify that the private WSS host does not forward the room management path.
4. Run the following to add just the video fields using a conditional secret version promotion. Wait for External Secrets to reconcile before verification. Restart the API only after verification succeeds. Check all replicas and deployment events.

```sh
pnpm exec node scripts/platform/media-credentials.mjs enable "$CTX"
kubectl --context "$CTX" -n careflow annotate externalsecret careflow-api force-sync="$(date +%s)" --overwrite
pnpm exec node scripts/platform/media-credentials.mjs verify "$CTX"
kubectl --context "$CTX" -n careflow rollout restart deployment/careflow-api
kubectl --context "$CTX" -n careflow rollout status deployment/careflow-api
```

5. Follow the [portal exercise](video.md) using the separate Dev URLs. Use virtual capture devices for the automated test. Record only aggregate WebRTC statistics. Verify the remote tracks in both directions and end the video separately from the consultation. Repeat on a second network before wider use.

Keep the server key, TLS private key and all join credentials out of diagnostics. Before the 180-day certificate expires, drain and disable, scale to zero, stage a replacement signing pair and leaf in the private media secret, replace the matched Kubernetes Secret and repeat preparation and verification. Retain the previous version until both sides pass. The operator owns rotation. No controller has permission to import the media secret into Preview.

Before increasing replicas, review private security group rules, Tailscale grants and a dedicated signing secret. The server requires Secret `careflow-livekit` key `keys` in the media namespace. Keep it out of Terraform and PR workloads. Scope access to the specific media server. Provide trusted HTTPS for management and WSS for browser signalling. Keep TCP 7880 separate from TCP 7881 and UDP 7882. Neither internal Service exposes a public listener.

The tentative ICE address is the private media proxy IPv4 address. The Helm guard checks range only. Verify current ownership and direct versus relayed connectivity. A single active server requires a stable mapping to that same server. Check both browsers' selected ICE pairs, audio energy and decoded video on two networks, UDP loss and TCP recovery, rejected unauthorized access, proxy restarts, node turnover and reconnection. A failed test blocks rollout. Do not open public ports as a fallback.

## Rollback

The internal TLS listener also accepts authenticated subscriber WebSocket upgrades for [private Dev speech](video.md#private-dev-speech). Drain open calls before changing this gateway. The external signalling listener never accepts room management calls.

When a subscriber stays in the starting state while browsers can talk, check both ICE paths. The active chart keeps the proxy as `node_ip` and sets `advertise_internal_ip` so the API can reach the private media node. Confirm both candidate types in an isolated synthetic room without logging addresses or grants. Verify selected proxy pairs in both browsers and finalized speech from each microphone after consent. A successful WebSocket upgrade alone does not exercise media connectivity.

For a planned rollback drain first, run the credential helper with `disable`, resync the API secret and confirm the video keys are gone before restarting the API. This removes only matching fields. If the source or certificate is unavailable, review the current and prior API versions privately and remove only the activation fields without reverting unrelated edits. Reapply the reviewed `--private-transport` bootstrap without `--activate` to return to zero and retain the proxies. Do not scale a reconciled Deployment directly.

Stop new admissions, drain rooms and outstanding closes before restoring the prior provider. Verify no Pod and wait for NodeClaim removal. If retiring the stack, stop reconciliation of both applications before explicitly removing owned resources. Delete the workload and Services first, then the empty pool, NodeClass and namespace. Confirm no instances or ENIs remain before separately reviewing destruction of the media root. Preserve the cluster and the application delivery roots.
