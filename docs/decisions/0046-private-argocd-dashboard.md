# View Dev reconciliation through a private read-only Argo CD server

Status · Accepted

## Context

[Dev delivery](0011-dev-delivery.md) uses Argo CD Core. A release operator needs to see resource health and sync status alongside Grafana without maintaining a port-forward. Installing the full distribution over Core would add a second set of installation defaults and grant the server cluster-wide mutations.

## Decision

Keep Core in place. Bootstrap [the dashboard](../../infra/argocd-dashboard) separately under operator control using the same image digest. Preserve the [application ingress project](0013-private-dev-ingress.md) and its namespace limit. Never grant an application permission to manage Argo CD itself.

- Reuse the owner-only Tailscale TCP 443 grant. Restrict pod ingress to the operator's matching proxy. The [operator](https://github.com/tailscale/tailscale/blob/v1.106.6/cmd/k8s-operator/ingress.go) terminates browser HTTPS and re-encrypts to the named HTTPS backend without verifying the backend certificate. The cluster network and operator remain trusted.
- Install a [restricted default project](https://argo-cd.readthedocs.io/en/stable/user-guide/projects/#the-default-project) first. Give the server only namespaced reads. Pre-provision the server's TLS key, session signing key and viewer hash so initialization needs no Kubernetes writes.
- Disable anonymous access, admin and exec. Grant a login-only viewer application and project reads for CareFlow projects, including previews. Keep promotions in Git and operations in the existing operator workflow.

## Consequences

One server and one proxy run continuously. The public certificate log reveals the DNS name. The server reads Secrets in the Argo CD namespace for its informers. Keep application credentials elsewhere. Application configuration and manifests are visible to the viewer, so keep secret values out of them. A dashboard outage leaves reconciliation running. [Enrollment and recovery](../runbooks/argocd-dashboard.md) remain operator responsibilities.

## Revisit

Replace the single local login with individual SSO identities before adding more operators. Review the proxy trust boundary before requiring verified backend identity.
