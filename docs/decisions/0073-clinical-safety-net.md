# Keep clinical cover and follow-through on the care item

Status · Accepted

Adopted in [#272](https://github.com/GeekEast/nestjs-101/pull/272). See [P2.1 delivery](../product/roadmap.md#p21-delivery) for the five-session check and [ADR 0074](0074-dev-clinician-cover.md) for the second test clinician.

## Context

A patient can read a message without acknowledging a review. A referral reply can arrive while the treating clinician is suspended. [Continuity](0071-continuity.md) already scopes work to a completed visit. [Staff access](0068-clinic-staff-access.md) must still allow immediate suspension. Transferring a patient's chart to solve a single outstanding result would expose unrelated visits.

## Decision

Derive responsibility in PostgreSQL from the visit clinician, the active assignee of a task and any accepted, current cover. When the assignee is inactive, fall back to the active visit clinician. If neither is active, keep the item visible to its clinic manager as unowned. A reply follows its thread. A new message starts from the visit and has no inherited cover. Keep [return plans](0070-follow-up-recall.md) in their own workflow and link to their existing review queue.

A manager can offer one item to an active practitioner at the same clinic for 8, 24 or 48 hours from the offer. The response window is two hours. Managers and candidates can see operational metadata, including the kind, staff, deadline, item reference and step. Omit patient identity, subject, body and visit identifiers. Reception retains its administrative inbox only. An offer leaves current responsibility in place. Acceptance replaces it for that item alone. Never grant access to the chart, other items, administration or future bookings. Check the recipient's membership revision on every access. Returning requires an active fallback. A manager may revoke immediately, even if it leaves work unowned. Expiry, closure and suspension take effect without waiting for a timer. Log explicit changes and clinician reads without copying the clinical text to audit.

Keep the review state for compatibility and add a separate follow-through step for new investigation and referral reviews. An overdue outstanding report can be chased, which moves the next check to tomorrow without rewriting the original due date. Share evidence only on review. Give the patient two Sydney calendar days to acknowledge or ask for a discussion. A request from either side requires a recorded discussion. After the receipt deadline, a clinician can record a completed discussion in place of acknowledgement. Check again the day after a response or contact. Only a clinician can close with a written outcome. Keep older completed reviews historical.

The action centre projects open work from the same authority as detail reads. A date becomes overdue on the next Sydney day and escalates on the second. An independent Temporal workflow rechecks up to 200 missing reminders per minute. Deduplicate by item, revision and signal. Per-reader reminder receipts, conversation reads, notification reads and patient acknowledgement are independent. Expose only the current signal. Never put clinical payloads into workflow history or send external messages. These are lab defaults, without a claim of clinical suitability.

## Consequences

- Deriving coverage avoids a second authorization store and a scheduler race. Reads cost extra joins. A busy queue may change between pages. Recheck authority and revision on every mutation. Database time governs expiry, even if an open browser has not refreshed.
- Apply the additive migration before starting the new API and worker. Finish replacing earlier writers before offering cover. Use the [API readiness gate](../runbooks/dev-delivery.md) for the new portal operations. The old UI can read a review but cannot complete the new actions.
- On failure, freeze new offers, inspect unowned and overdue counts, and recover the worker. SQL remains authoritative during an outage. Roll back portals first if needed. Keep a cover-aware API while there is active or historical safety data. Roll forward when the migration refuses to drop history.
- [Integration tests](../../test/continuity.test.ts) check authority, isolation and concurrent writes. The [bounded model](../../formal/delivery/Handover.tla) checks one offer across suspension and reactivation and distinguishes opening from clinical closure. It does not prove query correctness or delivery time.

## Revisit

Review thresholds with a clinic before changing the lab scope. Revisit the scan when queue lag exceeds an escalation interval, or when teams need whole-roster delegation, permanent reassignment or external outreach.
