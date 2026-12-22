# Keep occupied Auto Mode nodes and route regional S3 traffic privately

Status · Accepted

## Context

Dev node events showed underutilization evictions between releases. New nodes pulled the same images over NAT, and private HTTPS checks timed out while singleton proxies moved. Keep the [shared platform](0010-environment-parity.md) and change the consolidation policy and routing in both profiles.

## Decision

Both environments use the same [Auto Mode workload pool](../../infra/eks/workloads.yaml). Consolidate only empty nodes after ten minutes. Replacing a busy node for a small compute saving can interrupt single replicas and force every image to download again. Accept some idle capacity. Expiration, drift and repair can still replace nodes. Keep the built-in system pool for the default NodeClass and [stage capacity before migrating](../runbooks/sandbox.md#switch-the-workload-pool).

Attach one regional [S3 Gateway endpoint](https://docs.aws.amazon.com/vpc/latest/privatelink/vpc-endpoints-s3.html) to all private route tables. It carries [regional ECR image layers](https://docs.aws.amazon.com/AmazonECR/latest/userguide/vpc-endpoints.html) without NAT processing fees. Keep existing IAM and bucket authorization. Registry requests and public image pulls still need NAT.

## Consequences

The operator owns the cluster-scoped pool. The application controller cannot create capacity during bootstrap. The private route change can interrupt open S3 connections. CI needs read access to refresh the endpoint and prefix list. Provisioning remains an operator action. Paid registry interface endpoints would leave the public image traffic unchanged.

## Revisit

Compare idle node hours, replacement events and NAT bytes after scaling down. Reconsider consolidation if spare capacity becomes a larger cost than repeated pulls and service disruption.
