# Separate patient and clinician browser sessions

Status · Accepted

[ADR 0054](0054-support-portal.md) activates the reserved Support role selector and third cookie. The two private Dev origins keep their original role restrictions.

[ADR 0055](0055-request-reliability.md) adds hosted identity verification and rotates the session for the selected portal. The role and cookie boundaries still apply.

## Context

Booking and scheduling are two views of the same visit. With one host cookie, a clinician login displaced the patient in the other tab. The old role warning prevented displaying the wrong account but made a two-sided review require separate browser profiles.

## Decision

Keep one SPA, Nest identity service and PostgreSQL session table. Dev has separate private origins for patient and clinician. The existing Web directory remains on the patient host. Route a bookmark for the other portal to its corresponding HTTPS name, retaining its query. Dev Nginx derives the portal from the host and replaces the client header. Keep the API and Grafana routes private.

Local development and each synthetic preview use one origin with two paths. The client sends `X-Careflow-Portal` on every portal API request and scopes its change notifications by portal. This selector may narrow permissions only. Nest checks the authenticated role for credential exchange and protected requests, and scopes revocation by role. Each portal gets a separate HttpOnly cookie. Direct API clients retain the original session and JWT contract when no portal is selected.

This replaces the single-cookie rule in [ADR 0022](0022-preview-sessions.md). Keep a single wildcard label per PR. The gateway filters incoming cookies by exact selector and rebuilds only the matching host-only cookie on session creation or logout. Preserve the origin, fetch metadata and SNI checks. Discard legacy preview cookies. Never treat a shared origin as protection against scripts on the other portal. Keep synthetic data and owner-only preview admission.

`Support` is the reserved name for a future operations portal. It has no route or login here. Keep the distinct receptionist and administrator grants. A product name grants neither.

## Consequences

One additional Tailscale proxy and certificate in Dev. No public ingress, schema migration, new identity service or new preview DNS record. Sessions expire after 15 minutes. A first login after cutover may be required. Do not import a shared session into either portal.

Check the gateway with the new APIs and Web together. Preview publishes both images for the same revision. Dev promotions are independent. During rollout an old Web client can still use the direct API contract, and an old API cannot enforce the selector. Wait for both pins and the private ingress before acceptance. For rollback restore compatible image pins and gateway revision, then explicitly retire the extra ingress if unused. Automated ingress pruning is disabled.

## Private lab credential exception

A reviewer may opt into a [stable synthetic doctor password](../runbooks/private-previews.md#preview-doctor) across trusted previews to avoid retrieving a new credential after each API rollout. The preview namespace holds its own copy. PR workloads receive no access to the Dev Secret. Reusing a test value across labs couples their exposure and requires rotating each copy. Never extend this exception to patients, other staff, signing keys or infrastructure credentials. Authentication still produces separate sessions by host and portal.

## Revisit

Review stronger origin isolation before putting sensitive data or untrusted code in preview. Define separate least-privilege workflows and access tests before implementing Support.
