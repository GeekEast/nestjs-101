# Expose only the Dev patient and clinician journeys

Status · Accepted

## Context

[Private Dev access](0013-private-dev-ingress.md) remains useful for the developer directory, Swagger, API tools and Grafana. The Web image also forwards arbitrary backend paths for Swagger. Publishing that service directly would make those paths reachable outside the tailnet. Browser review now needs access from ordinary devices.

## Decision

Add one separately approved, regional HTTPS Application Load Balancer (ALB) and a dedicated Nginx gateway. Keep the [Web and API releases](0015-web-delivery.md) and their ClusterIP services unchanged. The gateway defaults to denial, sends the root to the patient portal and proxies only portal files and the Web client's specific API methods and paths. Never expose a general prefix proxy. Keep the operator workspace, database, Argo CD and [PR previews](0022-preview-sessions.md) private.

The ALB accepts one DNS name. A host-only cookie, same-origin checks and a session-only API boundary isolate this site. The proxy replaces caller-supplied headers. Its public marker can only restrict the existing authentication policy. NestJS rejects internal staff roles at session creation and on authenticated requests (IAM-003). Existing clinic and object checks still apply.

The operator root manages the ALB, target group, certificate, second public subnet and narrow security group rules. EKS Auto Mode registers private proxy IPs with a TargetGroupBinding. The existing public route table serves the extra subnet. Workloads and NAT placement stay unchanged. Keep external DNS under the domain owner's control.

## Consequences

The resource-local Trivy AWS-0053 exception is intentional for this ALB only. Accept TCP 443 only, return 404 for other hosts, and limit the target path to the gateway port. The gateway has a separate network policy, request limits and no workload credentials. The ALB terminates TLS. The private hop to the proxy uses HTTP. The single proxy replica can be unavailable during rescheduling. IP throttling cannot prevent distributed abuse. Anonymous synthetic registration writes to Dev, so watch costs and data growth. Do not enter real health information.

An ALB and public IPv4 addresses incur charges even when idle. Removing the DNS record alone neither closes access nor stops billing. Review the [rollout and retirement procedure](../runbooks/public-dev.md) before activation.

## Revisit

Reconsider rate limits, admission, WAF, internal TLS and redundant proxies before a larger audience or any real data. Review each new client operation explicitly. Never inherit future API endpoints automatically.
