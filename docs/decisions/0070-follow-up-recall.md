# Keep return plans distinct from booked visits

Status · Accepted

## Context

A consultation can end with written advice, a specific request to come back, or both. An appointment reminder only runs after a patient chooses a time. Reception also needs a work list for patients who never book. A clinical note is the wrong input for that list.

## Decision

Only the assigned clinician may request one structured return at completion. The existing completion command remains available for unstructured advice. The additional route fails closed on an older API. A return uses the source clinic and service, an inclusive Sydney date window, one or both of video and in-person care, and the original clinician by default. A clinician may allow another eligible practitioner at that clinic. The patient needs an explicit warning to confirm a time outside the window. Record the exception on the linked booking or move.

Use the completed visit as the plan ID. PostgreSQL serializes a booking and a plan change on the plan row. Reuse the scheduling command, quote, eligibility, uniqueness constraints and transaction for a booking by either portal. Check the reviewed plan revision and patient under lock. Moving keeps the link. Cancelling clears it and reopens the plan. Attendance is confirmed only by completing the linked consultation. A separate booking without the source ID never fulfils a request automatically. Never infer a plan from old free text.

The patient can ask reception for help or decline. Reception can record a decline, an unsuccessful contact, a callback or a request for clinical review. Only the requesting clinician may edit an open plan, withdraw it, or reopen a decline after renewed patient agreement. Keep actor, revision and outcome history. Only the patient projection joins the patient-facing instructions. Do not expose charts, prescriptions or contact details to the queue. A staff session requires the existing schedule read or on-behalf booking permission, including the current graph check where enabled.

Use the [existing workflow worker](0050-temporal-notifications.md) to check a bounded set of due plans every minute. For an open plan, issue at most one booking reminder from the first recommended day. The completion fact, version and reminder kind identify the receipt. Respect reminder and simulated email preferences. Check the plan again before reserving a Mailpit send. A reserved send can finish after a concurrent decision. A closed plan disappears from the active reminder feed. Reopening can restore the existing reminder but does not generate repeated mail. Overdue status and callback dates use SQL state even when Temporal is unavailable.

## Consequences

The API and all workflow roles must use the migrated database. Apply migration 29 before rolling out writers. The original notification feed omits the new kind for older clients. Release the updated API before relying on the new screens. If rollback is necessary, pause scheduling writes while reverting the application group and reconcile links against appointment state before resuming. Retain the tables and receipts. The down migration refuses to drop plans after first use.

## Revisit

No external calls, real email, SMS, cross-clinic fulfilment or automatic clinical decisions. Revisit queue paging, contact escalation, covering clinicians and additional channels before a large clinic rollout.
