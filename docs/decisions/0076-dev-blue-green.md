# Gate Dev pins on wire compatibility and portal traffic on candidate health

Status · Accepted

## Context

[ADR 0075](0075-release-verification.md) establishes independent release checks and a local Patient trial. A source diff cannot cover an older provider selected by a promotion. An HTML readiness check can succeed while JavaScript is missing. Extend that trial to three independent Dev portals. Keep the publisher, private readiness feedback and protected merge boundaries of ADR 0075.

## Decision

For EF-03 the unprivileged promotion check compares the actual reader and provider revisions with oasdiff, including historic pins. A portal brings its own required operations and expected schemas. The API must satisfy all three selected readers. Reject an API rollback across a change in the migration sources. This conservative rule can also block a harmless edit. Repair forward when safety is uncertain.

For EF-04 use [blue-green delivery](https://argo-rollouts.readthedocs.io/en/stable/features/bluegreen/) for each Dev portal. Kargo checks API readiness before the pin changes. Argo CD reconciles the chosen chart and digest. Argo Rollouts checks the candidate before a Service carries user traffic. Keep the API on its migration-aware Deployment and leave Preview on disposable Deployments. A weighted canary would need traffic management and a meaningful sample of user traffic.

Install the [controller](../../scripts/platform/rollout-controller.mjs) in namespaced mode. Only the operator owns its role, the four resource definitions and the synthetic analysis Jobs' templates. The portal projects can manage Services and Rollouts. The controller can create ReplicaSets and Jobs in the workload namespace. Treat it as a trusted workload administrator even with named Service patches and no general Secret reads. No public listener or new cloud identity is needed.

## Consequences

The existing [read-only check](../../.github/workflows/dev-promotion.yml) now needs root development dependencies and Docker for differing contracts. Keep the privileged publisher dependency-free. An older chart without a Rollout can no longer restore a portal by pin alone. Retain a known good compatible pin and test against both reader generations before removing fields.

Budget one small controller and a temporary second replica and analysis Job per changing portal. A failed candidate leaves the desired pin ahead of serving traffic. Verify the active selector independently of the desired digest. Follow the [transition and recovery procedure](../runbooks/release-rehearsal.md#operate-dev-portals). No automatic database downgrade is safe to infer from this probe.

## Revisit

Reconsider separate workload namespaces before sharing this cluster with untrusted publishers. Add session-level analysis or traffic splitting when synthetic checks miss regressions and the volume supports a useful observation window.
