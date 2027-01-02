# Keep post-visit work in its source clinic

Status · Accepted

[ADR 0072](0072-in-progress-work.md) adds scoped paging, conflict recovery and independent refund scans.

## Context

[Follow-ups](0070-follow-up-recall.md) connect a return booking to the visit that requested it. Patients also need non-urgent advice, reports and renewal decisions. A receptionist may resolve an administrative conversation without reading a chart. The clinic manager needs the original booking terms even after a price change.

## Decision

Keep the completed appointment as the source for each inbox item. Use separate clinical and reception conversations. Query the actor's current membership and exact object on every read and command. Assignment shares just the task with an active clinician at this clinic. The treating clinician retains oversight. There is no cross-clinic propagation or automatic access for a covering clinician.

Use a constrained state machine per kind, immutable entries, monotone read receipts and a locked revision on every decision. Store only plain text, including small UTF-8 reports. Render escaped text and download a fixed text filename. Do not ingest arbitrary files or send documents externally. A referral draft stays private until a clinician records simulated handover. Hold returned results and replies until clinician review. Renewals reference a confirmed, active version in the medical record. Recheck before approval. A lab decision does not change the medicine or issue a prescription.

Keep the board in PostgreSQL and refresh on focus and at short intervals while open. Due dates use the Sydney calendar. Each operation commits the state, history and audit together. There is no external notification on a clinical write. Nothing enters a broker or a workflow history. Revisit pagination and push updates with larger clinics.

Extend [manager access](0068-clinic-staff-access.md) to change the service label and integer AUD fee under a revision check. Existing terms survive a change. A service lock orders new quotes against edits. Count bookings and completed visits by Sydney visit month, cancellations separately, and published slots once across modes. Net receipts exclude refunded invoices. These are operational figures for a synthetic lab.

## Provider boundary

Extend [Support](0054-support-portal.md) and the [persistent sweep](0053-persistent-workflows.md) for a full Stripe Sandbox refund only after a review request and manager confirmation. Require the durable worker configuration before reserving one order per paid invoice. The Temporal activity leases orders and checks the Checkout Session, payment, amount, currency and opaque request identity. Reconcile a prior refund before creating one. Never issue a fresh create after 23 hours. The same request ID survives retries. An ambiguous or denied call stays visible for manager review. Only a matched success changes the invoice. Keep simulated refunds separate. No new provider grants, real calls to patients or live payments.

## Consequences

Use migration 30 and the updated application grants before writers. The new tables retain decisions and reports. Roll back readers and writers together if needed. Retain the schema and pending orders, reconcile them before retrying and never bypass the review with a simulated refund. Down migration refuses used history. Existing scheduling replay, queue order and TLA+ and Lean invariants do not change. Verify authorization, revision races, quote changes and lost provider responses with [PostgreSQL tests](../../test/continuity.test.ts).

## Revisit

[ADR 0081](0081-clinical-files.md) adds a separate local path for scanned visit files. Existing text reports retain these rules. Require a separate decision for outbound delivery, new provider permissions, a clinic-wide clinical inbox or live transactions.
