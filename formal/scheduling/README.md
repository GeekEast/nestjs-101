# Can two replicas double-book?

Run `pnpm model:check scheduling` from the root. Docker downloads the pinned Java image and checksum-verified TLC jar on the first build. The checker runs offline. CI and `pnpm verify` run all models with `pnpm model:check`.

## What the model checks

The [TLA+ specification](Scheduling.tla) explores three independent booking requests at one UTC instant in one clinic. A requests slot 1 for patient 1. B wants the same slot for patient 2. C wants slot 2 for patient 1. TLC explores all reachable states of this finite model, including cancellations and stale availability reads.

| Rule | Safety invariant | SQL arbitration | Evidence in the implementation |
|---|---|---|---|
| SCH-001 | `UniqueSlot` | `one_per_slot` | Two API instances race eight patients for one slot |
| SCH-002 | `UniquePatient` | `one_per_patient` | Two API instances race one patient across practitioners |
| SCH-005 | `ActivePublished` | `active_visit_requires_publication` | Two API instances race booking and withdrawing slot 1 |
| SCH-006 | `OneMovePerReview` | Compare the reviewed version under the visit lock | Two API instances propose different new slots from the same version |

[Reschedule](Reschedule.tla) isolates two reviewers of one scheduled visit. Both alternatives are free. A review may happen before or after the other tab commits. The guarded model admits at most one change per reviewed version. Removing the comparison lets both tabs read version one and both commit. This bounded model covers stale writes. The replica test also checks facts, audit entries, free slots and outbox rows.

See [the index definitions](../../apps/api/src/db/schema.ts), [the transaction](../../apps/api/src/db/appointments.ts), [database tests](../../test/postgres.test.ts) and [ADR 0003](../../docs/decisions/0003-postgresql.md). Run `pnpm infra` then `pnpm test:db` to exercise the real implementation.

## Read a counterexample

The [runner](../check.sh) requires all three invariants to hold, then disables one constraint at a time. With the publication key disabled, a withdrawal can race a booking that read an open time. TLC must find an active visit on a withdrawn slot. A parser failure or an unexpected success fails verification. The model includes one withdrawal and allows stuttering once no request can proceed. Republication and clinic authorization are covered by database tests.

```mermaid
sequenceDiagram
    participant A as API replica A
    participant DB as Booking store
    participant C as API replica C
    A->>DB: Check patient 1, slot 1
    DB-->>A: Available
    C->>DB: Check patient 1, slot 2
    DB-->>C: Available
    A->>DB: Commit slot 1
    C->>DB: Commit slot 2
    DB-->>C: Conflict with patient index, double booking without it
```

The availability check represents an optional client read. `Commit` abstracts the SQL outcome as one atomic decision. Cancellation removes a booking from the active set. The model assumes database atomicity and does not verify TypeScript, PostgreSQL internals, crash recovery, fairness, rescheduling or variable-length intervals. Keep the model and race tests aligned when changing either index.

**Exercise** — Change the commit guard to trust the earlier read. Predict the shortest failing trace, run the checker and explain why a process-local lock would still leave a race. Restore the guard and run the database tests.

## Receipt recovery

[Receipts](Receipts.tla) models two replicas for the same scoped command within the receipt lifetime. Either may commit before the caller receives a reply. Atomic mode must preserve one effect and consistent replies. The split variant permits a crash between effect and receipt and must violate OneEffect. This safety model excludes expiry, digest collisions and progress assumptions. Run the scheduling group with the existing TLC image. See the [HTTP and SQL checks](../../test/reliability.test.ts) for mismatched commands and expiration.
## Waitlist

[Waitlist](Waitlist.tla) explores a single released slot, two successive recipients and eventual public booking. Both old and current browsers can submit a decision. The guarded protocol requires a current recipient and an unbooked slot. The stale variant must violate OnlyCurrent and the race variant must violate OneWinner. Expire abstracts a handoff or release. The model checks safety. [Database tests](../../test/waitlist.test.ts) exercise actual deadlines, eligibility, receipts and crash recovery.
