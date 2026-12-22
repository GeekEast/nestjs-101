# Private PR previews

## Review a change

1. Open an owner-authored PR from a trusted branch of this repository targeting main. Add `preview` only after reviewing the code and who can push. Leave `preview-ready` to automation. Forks and other authors use [kind](operations.md).
2. Wait for Cloud preflight and Publish private preview. Allow another polling interval and pod startup. Connect to the approved tailnet and open `https://pr-<number>.<preview-zone>/docs`. Use a clean browser profile. Register a synthetic patient, obtain a bearer token and book a seeded slot. Check the patient timeline. Never enter real records or Dev credentials.
3. Push a change. Expect a short interruption, a fresh database, new credentials and an empty queue. Confirm the previous login fails. Closing the PR or removing `preview` triggers Argo cleanup. Verify the Application, Deployment, Service, ConfigMap and policy are gone. The shared wildcard still resolves and the gateway should report an unavailable upstream.

## Operator bootstrap

Keep the zone, project, backend and tailnet IP in private operator configuration. Use a verified Dev context and the existing [private access controls](../decisions/0013-private-dev-ingress.md). Reserve the labels `preview` and `preview-ready`. Only the publisher may assert readiness.

- Apply [entry.yaml](../../infra/preview-platform/entry.yaml). Confirm the operator proxy belongs to the owner-only Dev tag. Record its assigned IPv4 address. Do not use a public load balancer.
- Initialize [preview-dns](../../infra/preview-dns/main.tf) with the existing protected S3 backend and project allowlist. Supply `account_id`, `zone_name` and `tailnet_ip`. Inspect a saved plan and obtain approval before applying. Delegate only the new child with the four names from `terraform output delegation`. Verify the wildcard at the parent and a recursive resolver. Re-plan the address if the Tailscale device is replaced.
- Inspect existing policies before applying [policies.yaml](../../infra/preview-platform/policies.yaml). The controller switch is cluster-wide. Verify policy endpoints and attempt a TCP connection from a throwaway Deployment to a known reachable Dev service. Stop if it connects. A standalone pod does not test the same enforcement.
- Download cert-manager from the Jetstack Helm repository using the package named in [the checksum](../../infra/preview-platform/cert-manager.sha256). Verify SHA-256 before installing release `cert-manager` in namespace `cert-manager` with [these values](../../infra/preview-platform/cert-manager.yaml). Confirm permission to use the ACME subscriber agreement. The controller uses Pod Identity and may write only challenge TXT records in the child zone.
- Install the shared gateway and create the restricted project and ApplicationSet from the verified Dev output. The domain and zone ID are operator inputs. Never publish rendered manifests. Review existing Argo health after enabling policies.

```sh
helm upgrade --install preview-edge infra/preview-edge -n careflow-edge \
  --set-string "domain=$PREVIEW_ZONE,zoneId=$(terraform -chdir=infra/preview-dns output -raw zone_id)"
kubectl -n careflow-edge wait certificate/preview-edge --for=condition=Ready --timeout=10m
terraform -chdir=infra/environments/dev output -json sandbox | node scripts/platform/preview-set.mjs | kubectl apply -f -
kubectl -n argocd get applicationset careflow-previews
```

## Diagnose and retire

Check the current PR head, both labels, image tags and ApplicationSet conditions. Public GitHub polling can be rate limited. Inspect quota, image pulls and readiness in `careflow-previews`. Confirm DNS with a public resolver if local rebinding protection filters the private address. Never bypass certificate validation. Check Certificate, Order and Challenge status before retrying issuance. Preserve port forwarding for Dev.

Unlabel previews first and verify cascading deletion. Immutable registry images persist after a PR closes. Review preview-only tags for manual removal while preserving release digests. Shared DNS, gateway, certificate controller and any extra nodes can incur costs. To retire the feature, remove the ApplicationSet and project, uninstall the gateway, remove child delegation at the parent and wait for caches to expire before seeking approval to destroy the DNS root. Remove the service and namespaces only after checking for other consumers. Do not disable cluster-wide network policy or remove shared CRDs as part of PR cleanup.
