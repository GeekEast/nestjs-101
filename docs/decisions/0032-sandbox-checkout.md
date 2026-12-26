# Reserve a patient invoice before Stripe Sandbox Checkout

Status · Superseded

## Context

[Simulated payments](0031-patient-payments.md) finish inside PostgreSQL. Hosted checkout can finish while a tab is closed. The provider, two API replicas and the returning patient can disagree temporarily. A return URL is under the browser's control.

## Decision

Keep simulation as the default. Use Stripe-only checkout in the local webhook lab or offer both choices in [private Dev](../runbooks/operations.md#private-dev-payments). Simulation is available only on an unreserved invoice. Never silently fall back. Use hosted card checkout in AUD. Only send a generic product name, the fixed amount, a random attempt reference and configured return URLs. Keep patient details, notes, credentials and card data out of CareFlow payment messages.

1. Lock the invoice by clinic, appointment and authenticated patient. Reserve a UUID and commit before calling Stripe. Share this idempotency key across concurrent requests. Persist the unique test session before handing its URL to the patient.
2. Verify the raw webhook body and signature through the Stripe SDK. Match the test session, attempt, payment mode, amount, currency, paid status and payment intent. A manual check retrieves the same session from Stripe. Both paths use the same row lock.
3. Record the payment intent, paid state and audit in one transaction. The unique session and payment IDs plus the terminal state deduplicate independent events for one full payment. No separate event inbox is needed. Only verified unpaid expiry releases a reservation. A cancellation link alone leaves it resumable.

## Consequences

Apply the additive migration before the API. Existing rows have null references and need no backfill. Update Web and all API replicas before opting in. Older readers may label a test payment as simulated. Keep the new schema and readers for rollback. Switch back to simulation after reconciling open sessions. Reserved invoices remain protected, even when Stripe is disabled. Restore access to the same sandbox to resolve them. The down migration refuses to discard attempts.

The [local exercise](../runbooks/web-delivery.md#stripe-sandbox) uses a dedicated sandbox and CLI forwarding. Private Dev instead runs bounded, outbound reconciliation on the API replicas. No public ingress, live charges or provider refunds. A shared due time gives each replica a short claim. Crashes postpone verification until that claim expires. A stale read still has to match the session and attempt under the invoice lock. This costs periodic reads and can delay settlement, but keeps Dev private when developer machines are offline. Simulated refunds cannot change Stripe payments. Never reuse a checkout key with different configuration while an attempt is unresolved.

## Revisit

Introduce a ledger and separately scaled reconciliation worker before supporting real money, refunds, partial payments or delayed payment methods. Review provider retention and callback delivery before enabling a shared environment.

See [ADR 0033](0033-payment-provider.md) for provider selection.
