# Let patients settle their own simulated invoices

Status · Accepted

## Context

[Consultation completion](0024-visit-summary.md) fixes one amount per appointment. The existing finance claim permits staff to pay or refund any invoice in a clinic. A patient needs to settle only their own invoice and may lose the reply after commit.

## Decision

Use a patient-only card simulation with a server-owned amount. Keep staff operations, including refunds and the simulated Medicare channel, behind the finance claim. The [billing controller](../../apps/api/src/care/billing.ts) scopes both listing and payment to the authenticated clinic and appointment owner. A row lock serializes decisions with staff updates. The status update and one audit entry commit together.

The appointment ID identifies the one possible full payment. A repeated card confirmation on a card-paid invoice returns 204 without another write. A refund or a different channel yields 409. Missing and foreign invoices both return 404. The browser rereads invoices after an uncertain outcome and never automatically resubmits.

## Consequences

The list shows current status by visit date. Payments can change page order. No new ledger, migration or external effects are involved. A second client can confirm the same settled state without learning who initiated the payment. The [database tests](../../test/postgres.test.ts) exercise concurrent requests, failed audit inserts and forbidden actions.

## Revisit

Revisit before partial payments, external processing or multiple attempts with independent outcomes. The invoice status alone cannot reconcile money moving outside the database.
