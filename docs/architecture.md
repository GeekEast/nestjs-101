# Architecture · where correctness lives

[Composition root](../apps/api/src/app.module.ts) · [Schema](../apps/api/src/db/schema.ts) · [Transaction](../apps/api/src/db/appointments.ts) · [Tests](../test/postgres.test.ts)

## Workspace boundaries

The [generated workspace graph](generated/workspaces.md) shows internal package dependencies. Each app builds without the other. The integration workspace is the only consumer of both app entry points. See the [decision log](decisions/README.md) for alternatives and review triggers.

The [contract package](../packages/contracts/src/index.ts) contains the wire format. The [worker](../apps/worker/src/validate.ts) validates incoming messages at runtime. Appointment transitions, database entities and authorization policy remain private to the API. The activity module has two hosts across the learning path. The timeline lab loads it in the API and the distributed lab loads it in the worker.

Use `workspace:*` for internal dependencies and add the corresponding TypeScript project reference. Dependencies shared across projects take versions from the [pnpm catalog](../pnpm-workspace.yaml). The root [solution](../tsconfig.json) builds all projects with `tsc -b`. Package exports resolve to compiled JavaScript and declarations, so Node and the compiler use the same boundaries.

## Keep scheduling in one consistency boundary

```mermaid
flowchart LR
  U[Patient or staff] --> H[Nest HTTP boundary]
  H --> D[Directory service]
  H --> B[Appointment command and query buses]
  H --> C[Chart and billing services]
  B --> P[Appointments port]
  P --> A[SQL adapter]
  A --> R[Pure transition rules]
  D --> S[(PostgreSQL)]
  C --> S
  A --> S
  H --> T[PDF thread]
```

A directory read is a conventional controller → service → repository path. Scheduling uses an application port because the persistence contract includes concurrency and multiple writes. The domain imports no Nest or ORM types. Nest decorators sit on handlers. The SQL adapter owns transaction sequencing and invokes pure transitions. Chart and billing code uses TypeORM directly. A port per CRUD operation would add little here.

**Change axis.** Hexagonal architecture explains who drives the operation and who implements persistence. Onion architecture explains the inward source dependencies. Neither requires deploying the domain separately. CQRS separates intent and reads in one process. Only the patient activity view has an independent datastore.

| Invariant | Authority | Contention behavior |
|---|---|---|
| A practitioner has one slot per half-hour | Unique clinic, practitioner and start time plus UTC grid check | Duplicate publication returns 409 |
| A non-cancelled visit owns its slot | Partial unique index `one_per_slot` | The competing insert waits on the unique key and loses if the winner commits |
| A patient has one visit per start time per clinic | Partial unique index `one_per_patient` | A different practitioner does not bypass it |
| Rescheduling preserves identity | Locked visit and immutable practitioner in [apply](../apps/api/src/appointments/domain.ts) | The old slot is freed only when the update commits |
| Late edits cannot cross completion | All chart writers and lifecycle commands take the visit row lock first | Completion requires notes and no pending request. A later edit gets 409 |
| Completion creates one invoice | Same transaction and invoice primary key | Failed completion rolls back. Payment and refund use conditional updates |
| An actor cannot choose a tenant by header alone | Guard compares requested clinic to verified identity, then scoped lookups and composite foreign keys | Wrong tenant header gives 403. Out-of-scope appointment ID gives 404 |

Fixed starts reduce overlap detection to equality. Variable-duration visits would need range overlap protection. Two concurrent moves to different free slots are serialized and both may succeed. Add an expected version if clients must detect stale edits.

## From request to commit

```mermaid
sequenceDiagram
 participant U as Practitioner
 participant G as Guard and controller
 participant A as Appointments adapter
 participant P as PostgreSQL
 participant W as Activity worker
 U->>G: POST /appointments/{id}/complete
 G->>G: Verify clinic, actor and consult claim
 G->>A: ChangeAppointment
 A->>P: BEGIN and lock scoped appointment
 A->>A: Check assignment and apply transition
 A->>P: Update snapshot and read chart
 alt Missing notes or unresolved request
   A->>P: ROLLBACK
   A-->>G: 422 incomplete
 else Ready
   A->>P: Insert invoice, fact, outbox and audit
   A->>P: COMMIT
   G-->>U: 201 completed
   P-->>W: Relay eventually publishes fact
 end
```

The lifecycle is `booked → rescheduled* → started → completed`, with cancellation available while scheduled. Those are facts. The snapshot stores `scheduled`, `in_progress`, `completed` or `cancelled`. Read detail replays ordered facts. List queries read the transactionally maintained snapshot. Chart text, prescription decisions and payments have their own state. Replaying appointment facts cannot recover those records.

`pnpm reconcile` runs a read-only REPEATABLE READ transaction. It checks envelope IDs, stream order, replay versus snapshot fields, invoice existence and outbox coverage. One snapshot prevents a concurrent commit from appearing as drift across the reads. This is an offline diagnostic for small datasets. It never modifies rows and cannot establish that a downstream consumer processed a message.

## Extract only the asynchronous work

```mermaid
flowchart LR
 A[Core API] -->|transaction| P[(PostgreSQL)]
 P -->|pending facts| R[Outbox relay in API]
 R -->|timeline lab| L[Local projector]
 L --> M[(MongoDB)]
 R -->|distributed lab| Q[RabbitMQ]
 Q -->|manual acknowledgement| W[Nest worker]
 W -->|inbox and timeline| M
 A -->|request and reply| N[NATS]
 N <--> W
 W -->|waiting entries| M
```

In `timeline` the [relay](../apps/api/src/delivery/relay.ts) calls the projector directly. In `distributed` the API has no Mongo connection. The worker hosts a Rabbit consumer, a simulated notification inbox, and a NATS responder for activity and waiting-room operations. These share a deployment because they are lightweight and use the same store. If independent scaling or failure isolation becomes necessary, split the handlers. A PDF worker **thread** is a separate CPU boundary inside the API.

| Failure window | Observable outcome | Recovery |
|---|---|---|
| SQL fails after snapshot write | No fact, invoice or partial transition commits | Retry after resolving the cause |
| Queue deleted while the relay is connected | A mandatory publish can be returned before its broker confirm | Treat the return as failure, retain the outbox row and declare the queue again on reconnect |
| Publish confirmed, relay dies before `sent_at` | Broker may receive duplicates | Event UUID is the Mongo `_id`. `$setOnInsert` records one simulated notification and activity entry atomically |
| Worker dies after Mongo write, before acknowledgement | Broker can redeliver | Same unique key absorbs the repeat |
| PostgreSQL appointment committed, queue removal failed | Waiting-room ticket may still be at the head | A subsequent match finds the same UUID and acknowledges it without inserting a second visit |
| Worker offline | RPC returns 503, Rabbit queue grows, bookings remain writable | Three failures open the breaker for 5 s. A single probe tests recovery |
| RabbitMQ offline | Pending SQL rows accumulate. A reachable timeline may lag | Relay reconnects, consumer reconnects, projection catches up |

The [Outbox / Inbox model](../formal/delivery/README.md) checks the relay and consumer crash windows. Its recovery guarantee assumes the worker eventually stops crashing. The [system test](../test/system.test.ts) exits worker processes on each side of the Mongo write.

### Why two messaging transports?

A patient joining the waiting room needs an immediate ticket. NATS request/reply carries the command to the worker, which upserts a Mongo entry by clinic and patient. The earliest entry is chosen by join timestamp and a deterministic tie-breaker. Two practitioners may observe the same head. A worker-generated ticket UUID becomes the PostgreSQL visit ID, so only one can commit. Acknowledgement deletes that exact ticket after commit. A timeout after removal is ambiguous. Check `GET /appointments` before retrying. An incompatible head can block this simple queue.

A completed visit does not need a synchronous notification response. RabbitMQ holds persistent work while the worker is offline. Native clients make confirms, manual acknowledgements, timeouts and reconnects visible. One database poller would be cheaper for a single small clinic. The two transports are an explicit learning comparison.

### CAP reasoning

During a partition, linearizable operations and successful responses from every reachable replica can conflict. A disconnected API cannot promise the last slot without the inventory authority. The system fails that write. A reachable timeline may still return previously projected facts and omit recent visits. Normal projection lag also happens without a partition. A 503 from an unavailable responder is different from a successful stale read. These single-node containers demonstrate application choices, not replicated consensus.

## Production gaps

- No real clinical, financial or messaging providers. The notification is a stored string. Real external side effects need a provider idempotency strategy and reconciliation. Both billing channels simulate a state transition only.
- Application-scoped tenancy, shared demo staff secrets, local HTTP, in-memory sessions, no broker authorization model and limited audit coverage. Activity includes pseudonymous IDs and times. Audit includes successful chart/profile reads and workflow changes. Neither is a comprehensive access log.
- Generic HTTP retries lack an idempotency key. The queue token covers only waiting-room assignment. No automatic repair, stream upcasting, retention, queue expiry, guaranteed message order or poison-message parking. Invalid envelopes are rejected. One relay is intended per stack.
- A doctor may start a future slot immediately for the exercises. Past completed relationships retain profile access in this model. Review both policies before expanding the domain.
