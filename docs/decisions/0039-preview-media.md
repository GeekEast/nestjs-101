# Isolate private preview media per pull request

Status · Accepted

## Context

A trusted owner PR still runs changeable code. Sharing the Dev LiveKit signing secret would let one preview administer unrelated rooms. A separate public endpoint or node per PR would add cost and exposure.

## Decision

Run a pinned unprivileged LiveKit sidecar alongside the private preview API. An init container derives a per-Pod key from ephemeral entropy. Only the generated media config is mounted into LiveKit. The API manages rooms over loopback. Pod replacement discards rooms and keys. A Web-only rollout keeps both. The disposable kind check remains media-free.

```mermaid
flowchart LR
  Browser -->|Private TLS 443| Edge
  Edge -->|PR host /rtc| SFU[PR LiveKit]
  Edge -->|turn-pr-N SNI| TURN[PR embedded TURN]
  TURN -->|Same Pod UDP| SFU
  API[PR API] -->|Loopback| SFU
```

The existing wildcard and Tailscale endpoint cover both names. Nginx selects the TLS listener by SNI, keeps portal cookies off signalling and exposes no management API. TURN terminates TLS at the edge. Both internal hops stay inside the sandbox network. The network policy admits only the gateway on three TCP ports and grants no egress. The relay allows the Pod's own private address. No host networking, routing to Dev, provider credentials or new DNS delegation is needed.

## Consequences

TCP relay can add latency. Both the gateway and the general-purpose preview Pod have limited capacity. Use synthetic pairs for functional checks. Dev remains the place to test direct UDP and real device behaviour. Roll back the preview chart and edge together if signalling or relay isolation fails. Retiring the preview destroys its media session.

## Revisit

Reassess the relay and resource limits before increasing concurrency or allowing untrusted previews.
