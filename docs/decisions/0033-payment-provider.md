# Select one patient payment provider per environment

Status · Accepted

[ADR 0053](0053-persistent-workflows.md) replaces the per-replica poller in workflow-enabled Dev with one durable sweep. Provider selection and payment verification still apply.

## Context

Patients saw a choice between simulation and Stripe Sandbox. This exposed a testing decision and allowed an unreserved Dev invoice to bypass hosted checkout. A browser may also be running an older build during independent deployment.

## Decision

Supersede [ADR 0032](0032-sandbox-checkout.md) for provider selection. Keep its Stripe reservation, ownership, expiry and settlement rules. The [care module](../../apps/api/src/app.module.ts) binds PaymentProvider with Nest useExisting. It reuses the checkout service, including its single polling timer per API process.

| Environment | Provider | How settlement is confirmed |
| --- | --- | --- |
| Local by default, CI and PR Preview | Simulation | One transaction under the owned invoice lock |
| Local Stripe exercise | Stripe Sandbox | Signed webhook or authenticated session lookup |
| [Private Dev](../runbooks/operations.md#private-dev-payments) | Stripe Sandbox | Outbound session checks on API replicas or a patient retry |

The patient reviews the full amount and confirms via POST /invoices/:id/payment without a request body. The API rejects supplied amounts or provider names. The existing simulation and Checkout endpoints remain for older clients and labs. Neither patient nor staff can simulate payment in Stripe mode. No production provider or real charge is enabled.

## Consequences

Old clients no longer receive the deprecated canSimulate flag. A reserved invoice remains protected if configuration changes. A provider outage leaves it pending. Reconcile open attempts before changing providers. No migration or backfill is needed.

Deploy the API first when possible. A new Web build reaching the previous API can temporarily fail to pay. It refreshes the list and never retries a write or switches providers automatically. After both components converge, repeat the [billing checks](../runbooks/web-delivery.md#patient-billing-and-payments).

## Revisit

Before enabling live payments, review settlement reconciliation, refunds, and the production credential boundary. Revisit provider selection if clinics require independent payment processors.
