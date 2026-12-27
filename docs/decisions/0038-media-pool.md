# Isolate self-hosted LiveKit on EKS Auto Mode

Status · Accepted

## Context

[Video admission](0037-video-consultations.md) belongs to the API. A media server needs long-lived UDP flows and predictable ownership of host ports. [LiveKit on Kubernetes](https://docs.livekit.io/transport/self-hosting/kubernetes/) requires one server per node with host networking and explicitly excludes private clusters from supported deployments. A working WebSocket proves only signalling. The private data path remains an experiment.

## Decision

Use the existing Dev cluster and Argo CD Core. Keep an independent [operator root](../../infra/media/main.tf) for the EC2 node identity, Auto Mode access entry and dedicated security group. Read the existing cluster subnets, review their routes before activation and explicitly disable public IP assignment. Do not modify the built-in pools or give the publishing roles infrastructure privileges.

Bootstrap two projects from private Terraform output. Only the platform project may reconcile [NodeClass and NodePool](../../infra/media-platform/templates/nodes.yaml). Only the workload project may reconcile the [Deployment and internal Services](../../infra/livekit/templates/media.yaml) in the media namespace. Both watch reviewed main and repair drift. Pruning is manual. Keep Git writes and Argo application edits restricted. A project kind allowlist cannot restrict cluster object names or the contents of a host-network Deployment.

Use on-demand capacity, dedicated taint and required node selection. Default to zero replicas. A separate approval gates connectivity and activation. One server uses one advertised endpoint, UDP multiplexing and TCP fallback. Recreate avoids splitting signalling and media across revisions. Allow 70 minutes for Pod termination and 90 for node termination. Stop new admissions and drain before voluntary changes. Forced termination can still interrupt a visit.

## Consequences

- No second cluster or host management pipeline. Active nodes incur EC2, storage and Auto Mode charges. Empty nodes become eligible for consolidation after five minutes. An idle call server still holds its node.
- Host networking exposes node loopback and potentially instance credentials. Restrict the host-network exception to the dedicated namespace, minimal node role, immutable reviewed image, non-root process and narrowly scoped service ports. Do not allow tenant or Preview workloads to deploy there. Taints control scheduling, not authorization.
- The transport opt-in does not enable the provider, supply signing keys or give Preview access. The standalone Dev root is experimental. Extract shared environment wiring before extending to Prod under [environment parity](0010-environment-parity.md).

## Private transport experiment

Review the Terraform plan separately from enabling the proxies. Allow only TCP 7880, TCP 7881 and UDP 7882 from the existing EKS cluster security group to the media group. This permits other workloads with the same source group. A host-network Pod cannot rely on ordinary Pod network policy for ingress isolation. Keep Preview egress denied and require server-side room grants before admitting participants.

After reviewing tailnet grants, the operator can opt in through the [bootstrap](../../scripts/platform/media.mjs). Argo may then manage Ingress only in the media namespace. Keep the two Services internal. Only the ICE Service gets a layer 3 proxy with its own tag. A separate Tailscale HTTPS Ingress routes the signalling prefix `/rtc` and its children to port 7880. No default backend, management route, public load balancer or Funnel. The certificate hostname is public. Keep the IP and tailnet suffix out of Git.

## Private Dev activation

The operator explicitly sets one replica and the verified ICE proxy address in the private Argo bootstrap. A zero-replica bootstrap is the rollback. A synthetic two-browser session can exercise the deployed application before supervised cross-network acceptance. This exception is limited to the owner's private Dev lab.

Keep the RoomService credential off the signalling path. In the active Pod, LiveKit listens on loopback TCP 7790 for HTTP. A pinned non-root Nginx sidecar forwards only signalling and a readiness check on TCP 7880. TCP 8443 terminates TLS for authenticated room creation and deletion. The shared cluster group can reach both ports. Only the signalling prefix has a Tailscale Ingress. The Web policy derives the HTTPS and WSS destinations from an exact Dev portal hostname. Preview remains disabled.

Terraform owns one recoverable Secrets Manager container. Use the existing Dev service-managed encryption convention. A private operator projects only the signing pair and TLS files to the media namespace. External Secrets remains scoped to the application namespace. The API receives the signing pair, endpoints and public leaf through its current secret. Only its Pod projects that leaf into the trust directory. Node trusts the extra self-signed non-CA leaf process-wide. Rotate it and the signing pair together after a drain, before the 180-day expiry. This manual coordination avoids broader controller permissions but requires an operator for recovery.

## Accepted Trivy exceptions

Keep each suppression next to the specific resource. Leave repository scanning and all other workloads unchanged.

| Finding | Approved scope and reason | Compensating check |
| --- | --- | --- |
| KSV-0009 | Only the LiveKit Deployment shares the host network. This exposes node-local services. | The [media check](../../scripts/platform/media-check.mjs) requires dedicated scheduling, non-root containers, no host PID or IPC, no privilege escalation and no mounted service account token. The gateway alone mounts read-only TLS files and a bounded memory scratch volume. |
| KSV-0024 | Only that Deployment reserves TCP 7880 for signalling, TCP 8443 for management TLS, TCP 7881 for ICE fallback and UDP 7882 for multiplexed media. | Match the exact host and container port tuples and both ClusterIP Services. Check the separate cluster-sourced ingress rules with the mock provider. No public listener. |
| AWS-0104 | Only the media security group's HTTPS egress rule permits TCP 443 to any IPv4 destination. The private nodes use existing NAT for registry pulls and external AWS APIs. This also permits arbitrary outbound HTTPS. | [Mock tests](../../infra/media/media.tftest.hcl) pin the group, protocol and both port bounds. DNS stays cluster-scoped. Review the live plan before apply. |

Reassess before adding any workload, host port or deployment environment. Remove the egress exception when a verified private registry and API path can replace it. Remove host exceptions when retiring the self-hosted server.

## Revisit

Follow the [operator checks](../runbooks/media.md). Require two real networks, verified ICE candidates, denial outside the tailnet, performance and node replacement evidence before expanding beyond the private experiment. If private ICE cannot be made reliable, compare a dedicated VM with native tailnet networking and the hosted provider. Preserve the same room ownership and close semantics.
