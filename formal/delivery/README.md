# Can a worker crash lose or duplicate an activity?

Run `pnpm model:check delivery` from the root with Docker. The [TLA+ model](Delivery.tla) starts after two valid facts and their pending outbox rows commit. Each fact has a distinct, stable event ID. The key distinction is between **delivery attempts** and **stored effects**. Several attempts can leave one activity entry per event.

## Follow one event

```mermaid
sequenceDiagram
    participant P as PostgreSQL
    participant R as Relay
    participant Q as SQS
    participant W as Worker
    participant M as SQL inbox
    P->>R: Pending event A
    R->>Q: Send event ID A
    Q-->>R: Send accepted
    Note over R,P: Crash before sent_at permits a second publish
    R->>P: Mark A sent
    Q->>W: Deliver A with manual ACK
    W->>M: Insert A on conflict do nothing
    Note over W,M: Worker exits before ACK
    Q->>W: Redeliver A after restart
    W->>M: Same ID, existing receipt unchanged
    W->>Q: Delete message
```

| Action | Implementation boundary |
|---|---|
| `SelectRow → Accept → Confirm → MarkSent` | The [relay](../../apps/api/src/cloud/delivery.ts) waits for a successful send before setting `sent_at`. The worker can receive an accepted copy before that update. |
| `RelayCrash` | Lose the relay's volatile state. Before acceptance this also represents a failed publication. After acceptance the broker keeps its copy and SQL can still request a retry. |
| `Receive → Project → Ack` | The [worker](../../apps/api/src/cloud/run.ts) deletes the message after the [SQL receipt](../../apps/api/src/cloud/delivery.ts) commits. One receipt exposes one simulated notification through the timeline join. |
| `WorkerCrash → Restart` | Visibility expires after an unacknowledged receive. A lost ACK has the same effect. A failed write and requeue are represented by the pre-write failure path. |

## What TLC checks

- **NoLostEvent** — Each ID still has a pending outbox row, a live relay or worker holding it, a queued copy, or a stored effect. A crash removes volatile ownership, exposing any lost event.
- **AtMostOneEffect** — Each ID has at most one stored effect, even after repeated crashes and duplicate publications. This models [EVT-003](../../docs/domain/business-rules.md).
- **Recovery** — Once crashes stop, both IDs eventually have exactly one stored effect and all outstanding work drains. Weak fairness of `Advance` rules out freezing enabled work forever. The relay has one failure available across the run. Worker crash and restart cycles are unbounded.

The [runner](../check.sh) also requires four counterexamples. Follow the action names in each TLC trace.

| Change or claim | Expected failure |
|---|---|
| Mark sent before publication | A relay crash leaves no pending row and no broker copy. |
| ACK before SQL commits | A worker crash destroys the last copy of the event. |
| Insert a new effect on every delivery | A crash after writing, followed by redelivery, produces a second effect. |
| Demand unconditional completion with the correct protocol | TLC finds a loop of crashes, restarts and redeliveries. Follow `Back to state` to see why the queue never drains. |

## Connect the model to the application

Compare `pnpm model:check delivery` with `pnpm test:property` after starting `pnpm infra`. The [fast-check property](../../test/delivery.property.test.ts) captures two real outbox messages, then schedules duplicates with an in-memory queue and the real SQL inbox. A negative control acknowledges a message lost before the write. Shrinking reduces the failure to one pre-write interruption. See the [team demo](../../docs/labs/verification.md).

Run `pnpm infra` then `pnpm test:system`. The [system test](../../test/system.test.ts) starts two [disposable worker processes](../../test/crash-worker.ts) in turn against one isolated queue. They exit before and after a real SQL commit. AWS Emulator makes the message visible again. A separate test leaves an unknown ID unacknowledged and verifies its arrival in the dead-letter queue. The test checks the original ID, deletes the duplicate and verifies the timeline.

The model assumes one relay, one consumer with one in-flight message, a durable queue that retains unacknowledged messages, and an atomic SQL insert. It abstracts queue ordering and excludes invalid payloads, storage loss, eviction, retry limits and external notification providers. It checks this protocol within those bounds. The TypeScript implementation still needs integration tests.

[Lease.tla](Lease.tla) separately bounds one ID and two overlapping relay claims. A delayed confirmation must carry the current token. Duplicate projection before deletion must leave one effect. Removing either check produces a safety counterexample. The model abstracts expiry as takeover and makes no latency claim.

**Exercise** — Split the notification and receipt into two writes. Add a crash between them. Check both possible orders and identify what a downstream provider would need to support before a retry is safe.
