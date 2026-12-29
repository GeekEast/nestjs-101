# Give two Dev applications private HTTPS names

Status · Accepted

The two initial hosts below established the access pattern. See the [environment directory](../generated/environments.md) for current services and [ADR 0054](0054-support-portal.md) for the Support exception.

## Context

The [Dev operations](0012-dev-operations.md) dashboard and API use ClusterIP services. A port-forward ends when its selected pod exits. One developer needs stable access without routing the VPC, exposing the Kubernetes API through a proxy or adding public load balancers.

## Decision

Install the Tailscale Kubernetes Operator once under operator authority. Federate the EKS issuer for one service account in a dedicated namespace. Bind a dedicated operator tag to a separate proxy tag in the private tailnet policy. Allow only the intended developer to reach those proxies on TCP 443. Keep Grafana and CareFlow authentication in place.

An opt-in Argo project watches [two standalone ingresses](../../infra/tailscale/ingress/services.yaml) on reviewed main. It can manage Ingress resources only in the application namespace. The application release, operations release and PR previews do not install the operator. Keep port-forward as the recovery path.

## Consequences

Each endpoint uses one proxy pod and a tailnet device. The operator also joins as a device and needs cluster-wide privileges. Restrict write access to operator resources, workloads and Ingress definitions. The proxy terminates HTTPS and uses HTTP to the existing internal service. Hostnames appear in certificate transparency logs. Federation avoids a long-lived OAuth client secret but depends on public issuer discovery and an external identity service.

Explicit removal prevents an accidental Git deletion from disconnecting a developer. This also means revoking access requires changing the tailnet policy or explicitly removing routes. See [installation and teardown](../runbooks/tailscale.md).

## Revisit

Reconsider this design if more users need differentiated access, the internal network becomes untrusted or single proxy downtime becomes unacceptable.
