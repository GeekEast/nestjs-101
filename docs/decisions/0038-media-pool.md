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
- No endpoint, provider switch, signing keys or shared Preview access in this stage. The standalone Dev root is experimental. Extract shared environment wiring before extending to Prod under [environment parity](0010-environment-parity.md).

## Revisit

Follow the [operator checks](../runbooks/media.md). Require two real networks, verified ICE candidates, denial outside the tailnet, performance and node replacement evidence before enabling Dev visits. If private ICE cannot be made reliable, compare a dedicated VM with native tailnet networking and the hosted provider. Preserve the same room ownership and close semantics.
