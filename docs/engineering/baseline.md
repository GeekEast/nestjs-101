# Baseline review

The starting point is the [monorepo conversion](https://github.com/GeekEast/nestjs-101/commit/6b46df06501ea209d5c2f88c8e0162c44575d6da). This review records limitations of the training application. It is not a production readiness certification.

| Area | Observed gap | Next proof to require |
|---|---|---|
| Language | `Visit` persists Appointment, `doctorId` means practitioner and consultations have no separate ID | Preserve wire names until a compatible migration exists |
| Access | In password mode demo credentials are shared across sites. [Hosted login](../runbooks/hosted-login.md) requires an explicit issuer, subject and clinic binding. Browser sessions use PostgreSQL digests and [restore across replicas](../../test/cloud.test.ts). JWT logout still relies on expiry. Tenant predicates live in application code. Completed encounters retain profile access. | Define revocation policy for JWTs and completed encounters before broadening access |
| API | Generated types and a [consumer fixture](../../packages/api-client/test/usage.ts) cover documented shapes. [Problem Details and keyed retries](../decisions/0055-request-reliability.md) cover Nest errors and appointment commands respectively. | Exercise a lost response on each newly protected writer |
| Scheduling | Equality assumes a fixed grid. Unversioned API callers can still overwrite an earlier move. The patient portal supplies a reviewed scheduling tag for changes. | [Replica race](../../test/postgres.test.ts) and [range and conditional request exercises](../labs.md) |
| Billing | Dev reconciles checkout and manager-approved full Stripe Sandbox refunds on independent Temporal clocks. CI and Preview use simulation. The [refund runbook](../runbooks/operations.md#sandbox-refund-recovery) covers expired leases and provider exceptions. | Verify escalation and add a ledger before live payments |
| Streaming | Application-only immutability, no upcasting, finite queue retention and manual dead-letter recovery | Rebuild a second projection and account for every duplicate or rejected ID |
| Operations | Synthetic appointment traces and aggregate refund alerts are available on the delivery dashboard. Alerts have no external receiver. | Verify alert routing and retention before relying on unattended escalation |
| Tests | A tagged scenario can exercise multiple rules. Some broad integration tests share setup. | Review assertion scope and split tests when failures become ambiguous |

Revisit the affected row when fixing a gap. Record enduring changes in the [decision log](../decisions/README.md).
