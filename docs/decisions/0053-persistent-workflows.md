# Persist Dev orchestration and reconcile existing Stripe Sandbox sessions

Status · Accepted

[PR #183](https://github.com/GeekEast/nestjs-101/pull/183) implemented the persistent worker platform for [appointment notifications](0050-temporal-notifications.md) and the shared Stripe Sandbox sweep. The [Dev application](../../infra/environments/dev/workflows.yaml) has its own rollout and recovery procedure.

[ADR 0071](0071-continuity.md) extends reconciliation to approved test refund orders.

[ADR 0072](0072-in-progress-work.md) separates refund scans from the original checkout clock.

## Context

The [notification lab](0050-temporal-notifications.md) survives a worker restart. The SQLite database in a private Preview disappears with the Pod. In [private Dev](0033-payment-provider.md) every API replica also owns a ten-second timer for unpaid checkout sessions. Replica count determines scan load. Deployments interrupt those timers.

## Decision

Opt in separately from normal application promotion. Operate Temporal Server in the existing private cluster with four fixed history shards. Use dedicated history and visibility databases and a separate login on the existing PostgreSQL instance. Run one server in Dev, with a restartable sidecar and schema initialization before namespace setup. Closed history has three-day retention. A restart can delay dispatch. Loss of the database needs recovery from backup. A local-only CLI server remains sufficient for disposable previews.

Run the durable worker inside each enabled Nest API replica. That process already holds the scoped SQL identity and restricted Stripe test key. The SQS worker and relay gain no billing permissions. The API serves requests while the worker connects. This costs memory per replica and couples available worker capacity to API deployment. Split the process if task lag or memory pressure warrants a dedicated process identity.

Keep appointment workflows separate by clinic and appointment. One shared workflow, `careflow-stripe-sandbox-v1`, schedules the existing bounded scan. Concurrent starters reuse the execution. The Activity runs immediately, then the workflow sleeps ten seconds between batches and continues as new after 360 batches. A failed scan retries with bounded backoff. SQL leases handle individual failed reads, overlapping deployments and Activity retries. A batch claims up to four sessions for thirty seconds. Scan capacity is deliberately small. Measure due work before increasing it.

The scan includes existing reservations without importing provider identifiers into workflow histories. One workflow per checkout would require another durable handoff, migration of outstanding sessions and explicit recovery for missed starts. Revisit if a bounded scan cannot keep up. A workflow cannot create Checkout, settle from a browser return or bypass tenant checks. The same locked transaction validates a test session, AUD amount and paid status before writing the payment and audit.

## Access and failure boundaries

Only the API receives a client certificate. A local gateway accepts mutual TLS for the workflow service and capture API. The server, membership ports and Mailpit source endpoints bind to loopback. The two named Tailscale proxies expose the inspector and capture reader separately. The UI disables write actions. The mail proxy allows read methods only. The preview wildcard and public DNS are unrelated.

PostgreSQL verifies the server name and trust bundle. Keep credentials in the existing secret-management path. Mailpit keeps a bounded disposable copy of synthetic mail. The SQL receipt survives capture eviction. This sandbox has no outbound mail relay. The dashboards can show synthetic session timing and identifiers, so restrict them to operators.

## Consequences

One host and one database instance remain shared failure domains. The platform needs a tested backup and restore procedure, connection headroom and an owner for certificate rotation. No cross-region failover or availability guarantee is implied. See the [rehearsal and rollout gates](../runbooks/durable-workflows.md).

## Revisit

Split the worker or increase capacity if the due queue grows across consecutive claim windows. Reassess database isolation before increasing history retention, adding another service or accepting a recovery objective that a single server cannot meet.
