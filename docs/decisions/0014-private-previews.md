# Share a synthetic PR preview over the tailnet

Status · Superseded

[ADR 0022](0022-preview-sessions.md) retains this lifecycle and changes the bearer-only restriction.

## Context

[Runner previews](0012-dev-operations.md) end when CI finishes. A reviewer sometimes needs a browser and several iterations on a branch. Running arbitrary contributions with access to Dev credentials would expose the shared lab.

## Decision

Keep kind for every PR. Allow the owner to opt a trusted same-repository PR into a short-lived review deployment. The [publisher](../../.github/workflows/private-preview.yml) runs from main after the offline job. A credential-free job builds the exact head. A separate runner publishes immutable preview tags with the existing registry role. Argo reads the PR number and revision, while the chart, destination, project and resource types come from reviewed main.

```mermaid
flowchart LR
  PR --> kind
  kind --> Gate[Owner, source, label, head]
  Gate --> Build --> ECR
  ECR --> Ready[Ready label]
  Ready --> Argo --> Pod
  Client --> Tailscale --> Edge[Wildcard TLS gateway]
  Edge -->|HTTP 3100| Pod
  subgraph Pod[One pod per PR]
    API --> PostgreSQL
    PostgreSQL --> Relay --> Emulator --> Worker --> PostgreSQL
  end
```

Use a dedicated PostgreSQL process, ephemeral storage and loopback SQS emulator per pod. Recreate the pod on revision changes. Accept downtime and data loss to avoid overlapping databases at one URL. A shared RDS schema would couple migrations, credentials, connection limits and cleanup to Dev. A managed database per PR costs more and slows iteration. Use Dev for IAM, managed service parity and durable migration tests.

## Consequences

The namespace is shared across previews. Restricted admission, quota, default deny, no service account token, no cloud identity, fixed templates and private TLS reduce exposure. This is a trusted-code lab. EKS can allow traffic during policy convergence. A label is also a decision to trust future pushes on that branch. Remove it before accepting outside commits. Use a dedicated project for untrusted execution.

DNS records and certificate names are public. The wildcard points to a tailnet address. The shared proxy terminates TLS and forwards bearer authentication only. Its key stays outside the preview namespace. Use a separate browser profile without parent-domain credentials. Test data and staff credentials are disposable. See [operation and teardown](../runbooks/private-previews.md).

## Revisit

Reassess isolation before extending access to other contributors. Reassess storage when reviews require data across revisions or managed-service migration tests.
