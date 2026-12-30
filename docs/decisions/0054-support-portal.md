# Delegate clinic operations through a separate Support session

Status · Accepted

[PR #191](https://github.com/GeekEast/nestjs-101/pull/191) implemented the Support portal. The [role and transaction tests](../../test/cloud.test.ts) cover the permission boundary.

[ADR 0071](0071-continuity.md) adds a manager-only Stripe Sandbox review path and a separate reception inbox.

## Context

Reception staff field requests while clinicians are consulting. They need the current schedule, attendance, message delivery and billing status. Using a clinician account would disclose charts and misattribute decisions.

## Decision

P0-24 opens on the Sydney day queue. Schedule shows published inventory by clinician. Patients groups visits, message state and invoices under the clinic member. On small screens details open as a separate view with a return path. Activity shows staff actions. Patient searches use a request body so names stay out of URLs.

Use `/support` with `x-careflow-portal: support` and a separate host-only session cookie on local and PR hosts. Verify clinic, member role and session at the API. Reject bearer-only access to Support and reject Support cookie use outside that controller except for session management. This extends [portal sessions](0023-portal-sessions.md). Cookie separation prevents accidental role mixing on a shared origin. It does not isolate malicious same-origin scripts.

In Dev use a [loopback port-forward](../runbooks/web-delivery.md#support-in-dev) to the Web service for Support. The [Web proxy](../../apps/web/nginx.conf) pins the two existing private portal hosts to Patient and Clinician. Both reject Support sign-in. A separate private Support host remains deferred.

| Action | Reception (`desk`) | Manager (`admin`) |
| --- | --- | --- |
| View operational data, book for an existing patient, move or cancel a visit, check in an in-person patient | Yes | Yes |
| Request billing review or check a delivery | Yes | Yes |
| Resolve a review or refund a paid simulated invoice in full | No | Yes |
| Refund Stripe, edit clinical information, consent or start a visit | No | No |

Reuse the slot, quote, version and arrival checks in the existing writers. Recheck arrival under the appointment lock for delegated moves and cancellations. Record staff reasons from fixed choices in the same transaction. Check-in requires an in-person visit within the existing 30-minute window. Leave patient self-service semantics unchanged. Delivery recovery uses the existing capture activity for pending mail. For uncertain delivery only a matching receipt can settle it. Never send again based on a missing receipt.

## Consequences

Operational projections exclude charts, intake, session tokens, arrival identifiers, payment references and message bodies. Reads reflect the latest committed state at request time. Today refreshes every minute when visible. The API rejects stale changes and the operator must review before retrying. The lab limits recent lists and uses a single review state per invoice. Audit retains the sequence of actions.

Apply the additive invoice review and audit reason migration before starting the new API. On rollback keep the new columns for evidence and restore the previous images. The edge route can be removed after active previews have finished using it. No new public host or external service is required.

## Revisit

Revisit for a dedicated Dev hostname, larger clinics needing paginated worklists or an external payment provider refund workflow with explicit authorization and reconciliation.

See [private Preview acceptance](../runbooks/private-previews.md#support-acceptance).
