# Private Dev access

Keep [port-forward](operations.md#investigate-delivery) available while enrolling. The standard routes are `careflow-dev-web`, `careflow-dev-clinician` and `careflow-dev-support` to their respective `careflow-patient`, `careflow-clinician` and `careflow-support` Services on port 8080, `careflow-dev-api` to `careflow-api:3100` and `careflow-dev-grafana` to `grafana:3000`. No Funnel, subnet routes, exit node, database or Kubernetes API proxy. Only the [separate media opt-in](media.md#private-transport) needs additional security group rules and a dedicated ICE grant.

The [Argo CD dashboard](argocd-dashboard.md) uses the same private grant and a separate proxy. Bootstrap its Ingress in `argocd` under operator control. Remove that route separately before uninstalling the operator.

## Tailnet prerequisites

Use a private device signed in to the intended tailnet. Confirm MagicDNS and HTTPS certificates with its administrator. The hostnames and tailnet DNS suffix will appear in public certificate transparency logs. Use only synthetic data.

Review the entire existing policy. The following is a fragment for the administrator to merge in the [access controls](https://login.tailscale.com/admin/acls) editor. Replace the example identity privately with the intended member. Never commit the live policy. Preserve unrelated access.

```json
{
  "tagOwners": {
    "tag:careflow-dev-operator": [],
    "tag:careflow-dev": ["tag:careflow-dev-operator"]
  },
  "grants": [
    {"src": ["owner@example.com"], "dst": ["tag:careflow-dev"], "ip": ["tcp:443"]}
  ]
}
```

Grants and ACLs are additive. A broad wildcard rule can grant access to everyone. Verify the effective policy with a positive test for the intended user and negative tests for another principal and other ports. Stop before enrollment if the policy cannot limit access. Never replace a shared tailnet policy wholesale.

## Bootstrap the operator

Use the verified private Dev kubeconfig with the exact cluster ARN in `CTX`. Confirm the project, selected Region, billing and spare node capacity. Do not share terminal output containing identifiers.

1. Read the issuer privately with `kubectl --context "$CTX" get --raw /.well-known/openid-configuration`. Verify the issuer and its public discovery and JWKS URLs match this EKS cluster. No anonymous cluster role binding is needed for its managed issuer.
2. Create a [federated identity](https://tailscale.com/docs/kubernetes-operator/manage-and-configure/workload-identity-federation) using the custom issuer URL and subject `system:serviceaccount:tailscale:operator`. Leave the audience blank for generation. Scope write access for Services, Devices Core and Auth Keys to `tag:careflow-dev-operator`. Keep the resulting client ID and generated audience in the operator session as `TS_CLIENT_ID` and `TS_AUDIENCE`. Never supply an auth key or client secret.
3. Run the commands below from a reviewed checkout. The [installer](../../scripts/platform/tailscale.mjs) verifies the archive hash and both image digests, checks the projected token and refuses to overwrite an existing installation. Review cluster-wide Helm permissions before installing. If an installation fails, inspect the release before retrying.

```bash
node scripts/platform/tailscale.mjs
node scripts/platform/tailscale.mjs install "$CTX"
kubectl --context "$CTX" -n tailscale rollout status deployment/operator
```

4. Confirm the operator is online with only its own tag in the Tailscale console. Check that no other workloads are requesting Tailscale ingress. Then opt in to [GitOps](../../infra/environments/dev/tailscale.yaml).

```bash
kubectl --context "$CTX" apply -f infra/environments/dev/tailscale.yaml
kubectl --context "$CTX" -n careflow get ingress -w
```

Use the five assigned HTTPS addresses on the enrolled client. Check `/patient` on Web, `/clinician` on the clinician origin, `/support` on the Support origin, `/health/ready` and `/docs` on the API, and `/d/careflow` on Grafana. Require a valid certificate, authenticated dashboard access and an anonymous 401 on `/api/dashboards/uid/careflow`. Confirm a different principal cannot connect. Verify no public load balancer appeared. DNS or certificate issuance can lag registration. Inspect operator events and effective permissions before retrying.

## Revoke and remove

For urgent revocation, remove the relevant grants first and verify the effective policy. Keep the controller running during cleanup. Remove the Argo Application without cascading, delete the five Ingress resources explicitly, wait for all five ingress proxy devices to disappear and remove the AppProject. Uninstall the Helm release `tailscale-operator` in `tailscale`. Remove the operator device, federated identity and unused dedicated tags. Check for shared CRDs before any removal. Finish this before the [Dev teardown](dev-delivery.md#promote-and-recover). Recreating EKS requires a fresh issuer binding.
