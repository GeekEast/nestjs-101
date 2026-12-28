# Notify ApplicationSet through a private Dev queue

Status · Accepted

## Context

After [the first Bazel deployment](https://github.com/GeekEast/nestjs-101/pull/166), the API pin waited 147 seconds before Argo CD began synchronization. GitHub runners cannot reach the private cluster. Keep [the dashboard](0046-private-argocd-dashboard.md) private and read-only.

## Decision

After the protected promotion merge succeeds, a separate main-only job assumes a send-only role and sends a constant hint to an encrypted Dev queue. A single dedicated Pod uses Pod Identity for receive and delete. It posts a fixed main push to the internal [ApplicationSet webhook](https://argo-cd.readthedocs.io/en/stable/operator-manual/applicationset/Generators-Git/#webhook-configuration). It has no Kubernetes API token or clinical credentials. Reuse a reviewed API runtime digest for Node and its SQS SDK. The consumer is operator-installed and independently pinned.

The message carries no desired state. ApplicationSets still resolve the two release files from Git. The queue has no dependency on the product outbox or its retry policy. Keep the existing polling interval as recovery for missing notifications, manual rollbacks and transient outages.

## Consequences

A queue, restricted IAM roles and a small Pod add cost. Twenty-second long polling limits idle requests. A batch of valid hints needs one refresh. A duplicate can cause an extra read of main. Invalid bodies are discarded. If the webhook fails, do not acknowledge. Hints expire after five minutes. There is no replay obligation or dead-letter queue because Git owns recovery. HTTP acceptance only enqueues the refresh. Verify actual deployment separately.

## Revisit

Reconsider the bridge if a private native integration becomes available, or measured latency savings do not justify the operator effort. See [Dev delivery](../runbooks/dev-delivery.md#private-refresh).
