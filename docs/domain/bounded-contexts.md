# Ownership and bounded contexts

These are responsibility boundaries within a modular monolith and one worker. The [workspace graph](../generated/workspaces.md) describes code dependencies. The [architecture guide](../architecture.md) shows transactions and deployments.

| Context | Authoritative writes | Collaborates through | Does not decide |
|---|---|---|---|
| Identity and directory | Clinic membership, account credentials, roles and intake profile | Verified actor and scoped profile lookup | Appointment capacity or payment |
| Scheduling | Slot publication, assigned practitioner, appointment snapshot and fact versions | Appointment commands, history and versioned facts | Permission to read notes or whether an invoice is paid |
| Clinical care | Chart contents, mock decisions and document markers | Appointment lock and completion preconditions | Patient identity, fee settlement or queue order |
| Billing | Invoice amount at completion, payment and refund transitions | Completion transaction and finance claim | Whether a request is clinically approved |
| Waiting room | Pending queue entries and the head ticket for a clinic | NATS join, front and acknowledgement | Final appointment uniqueness, which belongs to SQL |
| Activity and notification | MongoDB inbox and patient timeline | Appointment facts, local projection or RabbitMQ | Whether a booking committed |
| Audit | Append-only application evidence of selected successful operations | Local writes with actor and target | Current appointment status |

## Deliberate seams

**Booking** creates a chart shell before clinical work begins. **Completion** is a scheduling transition subject to care rules and creates a billing obligation atomically. Those operations justify sharing the PostgreSQL transaction for now. See [ADR 0001](../decisions/0001-modular-monolith.md).

**Matching** crosses stores. The worker owns queue order. The API arbitrates simultaneous attempts using the ticket ID and slot constraints, then removes that exact entry. **Projection** is asynchronous and can be rebuilt from facts. Never authorize a chart read or promise a free slot using projected activity.

A new shared package needs two actual consumers with identical semantics and an explicit owner. The current shared vocabulary is [contracts](../../packages/contracts/src/index.ts). Keep entities, auth policies and ORM models local unless a new decision establishes a stronger shared contract.
