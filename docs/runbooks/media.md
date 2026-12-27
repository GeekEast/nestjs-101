# Dev media platform

[ADR 0038](../decisions/0038-media-pool.md) separates infrastructure from activation. This stage leaves the [local video lab](video.md) intact. It does not route any Dev calls. Never use real patient data.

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

## Separate network experiment

Before increasing replicas, review private security group rules, Tailscale grants and a dedicated signing secret. The server requires Secret `careflow-livekit` key `keys` in the media namespace. Keep it out of Terraform and PR workloads. Scope access to the specific media server. Provide trusted HTTPS for management and WSS for browser signalling. Keep TCP 7880 separate from TCP 7881 and UDP 7882. Neither internal Service exposes a public listener.

The tentative ICE address is the private media proxy IPv4 address. The Helm guard checks range only. Verify current ownership and direct versus relayed connectivity. A single active server requires a stable mapping to that same server. Check both browsers' selected ICE pairs, audio energy and decoded video on two networks, UDP loss and TCP recovery, rejected unauthorized access, proxy restarts, node turnover and reconnection. A failed test blocks rollout. Do not open public ports as a fallback.

## Rollback

Stop new admissions, drain rooms and outstanding closes before restoring the prior provider. Revert replicas to zero in Git, verify no Pod and wait for NodeClaim removal. If retiring the stack, stop reconciliation of both applications before explicitly removing owned resources. Delete the workload and Services first, then the empty pool, NodeClass and namespace. Confirm no instances or ENIs remain before separately reviewing destruction of the media root. Preserve the cluster and the application delivery roots.
