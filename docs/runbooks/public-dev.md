# Public Dev portal

This is an optional operator deployment under [ADR 0023](../decisions/0023-public-dev-portal.md). It shares the synthetic Dev database. Running CI, promoting an image or planning Terraform does not enable public traffic.

## Review before activation

1. Verify the Dev project, selected Region, budget, current price of an ALB and two public IPv4 addresses, DNS ownership and absence of conflicting records. Keep state, plans, real values and credentials private. Verify the EKS context and cluster security group used by the target pods. Confirm that the two ALB subnet ranges in the gateway configuration match the reviewed plan.
2. Run `node scripts/platform/public-portal.mjs` and the cloud checks. Run the Terraform mock tests with the locked provider. This root adds networking outside [automated Dev Terraform](dev-delivery.md). Use the existing private state bucket, allowed project ID and the dedicated key in [the root](../../infra/public-dev/main.tf). Supply `TF_VAR_account_id` and `TF_VAR_hostname` locally.
3. Initialize with `terraform -chdir=infra/public-dev init -lockfile=readonly -backend-config="$PRIVATE_BACKEND"`. Plan with `terraform -chdir=infra/public-dev plan -out="$PRIVATE_PLAN"`. Review the saved plan and digest, including rules added to existing security groups. No DNS writes, IAM changes, NAT, database changes or replacements are expected. Confirm approval of the exact plan and the external DNS actions before execution.
4. Merge the reviewed source and verify API promotion with `pnpm dev:release` before binding traffic. Confirm the new API refuses internal staff roles on the public channel. Retain operator access through Tailscale.

## Approved rollout

1. Apply the reviewed saved plan only. During the ACM validation wait, inspect the certificate in the selected Region. Add only its validation CNAME at the external DNS provider. Keep it for renewal. The provider may append the parent domain automatically. Expect certificate names to appear in public transparency logs. If the wait times out, inspect partial state, re-plan and request fresh approval.
2. Check the DNS target, hostname and target group ARN from private outputs. Confirm the target group belongs to the verified project and VPC. Compare the `cluster_dns` output with the resolver in a Dev Web pod. Auto Mode can supply DNS without visible CoreDNS pods. Only the verified resolver may receive DNS traffic. Install the separate gateway only after the approved ALB and role checks are ready.

```sh
helm upgrade --install public-portal infra/public-dev/gateway --kube-context "$CTX" \
  -n careflow --atomic --wait --timeout 4m \
  --set-string hostname="$HOSTNAME_DEV" --set-string targetGroupArn="$TARGET_GROUP_ARN" \
  --set-string clusterDns="$CLUSTER_DNS"
```

3. Check the binding and target health. Inspect network policy, DNS egress and security groups on failure. Use `curl --connect-to "$HOSTNAME_DEV:443:$ALB_DNS:443" "https://$HOSTNAME_DEV/patient"` to check TLS, SNI and routing before publishing DNS. The host header is routing, not an access control. The listener can already receive traffic when targets are healthy.
4. Create the single Dev CNAME to the ALB DNS target. Leave the apex, mail and Preview delegation alone. From outside Tailscale check the root redirect, both portals, old bookmarks and fingerprinted assets. Exercise registration, login, booking, cancellation and logout with synthetic data. Test unauthenticated requests and require denial for Swagger, OpenAPI JSON, bearer issuance, internal roles, audit, health, metrics and all paths outside the allowlist. Recheck private Dev and preview access.

## Withdraw access and retire

For urgent isolation, block the public listener or its ingress under operator approval and verify the endpoint is unreachable even with forced DNS. Remove the Dev CNAME. Retain ACM proof while the certificate is in use. Never leave a dangling alias. Keep Tailscale available.

For permanent teardown, remove the ALB forwarding rule before releasing its target group. [EKS Auto Mode can delete a target group with its binding](https://docs.aws.amazon.com/eks/latest/userguide/auto-configure-alb.html). Review staged removal plans with the operator. Uninstall the Helm release while the controller and cluster are available. Refresh state after unbinding and review a fresh destroy plan for this root before any platform teardown. Check that the listener, ALB, target group, dedicated security rules, subnet and certificate are gone. Remove the proof record only if no other certificate needs it.
