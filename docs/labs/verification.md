# One event, three verification methods

A patient books a visit. The worker records a notification, crashes and receives the same event again. How many notifications should the patient see?

**Property-based testing** runs the implementation with many generated retry schedules and shrinks failures to a small reproducible example. **TLA+** lets us specify which actions can interleave. TLC explores the reachable states of that bounded model. **Lean 4** proves a statement about a mathematical definition for every finite input sequence. All three address the same business rule. An event may arrive several times and should have one visible effect.

## Five-minute walkthrough

Run these commands from the repository root. The first build downloads Docker images. Lean uses Linux AMD64.

```sh
pnpm install --frozen-lockfile
pnpm infra
pnpm test:property
pnpm model:check delivery
pnpm proof:check
```

### 1. Predict the failure

An acknowledgement tells the queue that it can discard the message. The SQS worker uses DeleteMessage. Assume there is only one copy of event A.

| Order | Result |
|---|---|
| Receive A, acknowledge, crash before writing | The queue and inbox both lack A |
| Receive A, commit, crash before acknowledging, receive A again | The SQL receipt already exists. The patient sees one entry |

### 2. Shrink a failure with fast-check

The [property test](../../test/delivery.property.test.ts) books and cancels through HTTP. Events A and B share an appointment ID. Deduplicating by appointment would discard a legitimate change.

Each trial starts with both IDs and up to six extra copies in a fresh queue model. The generator chooses up to twelve actions. `before` stops before the SQL write, `after` loses the acknowledgement and `ack` succeeds. Healthy delivery resumes when the actions run out. Each step compares real PostgreSQL receipts with the expected set. Both IDs must remain after the queue drains.

The suite runs 50 trials including a fixed fault schedule. A deliberately broken implementation deletes before committing. Look for the minimal failure.

```json
{"copies":[],"attempts":["before"]}
```

One interruption is enough. The test models redelivery by retaining the queue head. Run `pnpm test:system` to [exit real worker processes](../../test/system.test.ts) and observe visibility timeout in the SQS emulator.

For an unexpected failure, rerun `pnpm test:property` with `FC_SEED` and `FC_PATH` set to the reported seed and path. Clear the path before exploring a new seed.

### 3. Follow a counterexample in TLC

Open [Delivery.tla](../../formal/delivery/Delivery.tla). Find the `NoLostEvent` counterexample for `earlyAck`. The trace `EarlyAck → WorkerCrash` corresponds to the single `before` action. In `noInbox`, follow `Project → WorkerCrash → Restart → Receive → Project` to see how the second write duplicates the effect.

The model treats writes as atomic. It bounds the system to two events, one relay with one possible crash and one worker that can crash repeatedly. Follow `Back to state` to see why deduplication alone cannot guarantee progress. The [lease model](../../formal/delivery/Lease.tla) separately covers two overlapping relay claims.

### 4. Prove a property for any finite delivery sequence

In [CareFlow.lean](../../formal/lean/CareFlow.lean), start with an empty inbox and apply `deliver` to A, B, A, A. A known ID leaves the inbox unchanged.

- `inbox_unique` proves by induction that every ID occurs at most once.
- `inbox_members` proves that exactly the supplied IDs are present. Always returning an empty list would satisfy uniqueness alone.

Would both proofs still hold if a worker acknowledged A and crashed before storing it? **Yes.** A never entered the sequence of writes. The delivery model and process tests address that gap.

See the [verification map](../engineering/testing.md). One receipt makes both the activity and simulated notification visible. A real external provider would need its own idempotency and reconciliation strategy.
