# Testing strategy

See the [team demo in Chinese](../labs/verification.zh-CN.md) for a side-by-side example of a real failure, shrinking, model checking and proof.

| Risk | Smallest useful check | Command |
|---|---|---|
| Domain transitions, credential configuration, envelope validation | Node tests with literal fixtures and controlled clocks | `pnpm test` |
| Assignment, constraints, rollback and concurrent writes | Two Nest application instances and a real PostgreSQL database | `pnpm test:db` |
| Interleavings of simultaneous bookings | [TLA+ scheduling model](../../formal/scheduling/README.md) with each uniqueness constraint disabled in turn | `pnpm model:check` |
| Crash windows and duplicate delivery | [TLA+ delivery model](../../formal/delivery/README.md) with safety, recovery and counterexample checks | `pnpm model:check delivery` |
| Different retry histories on the real stack | Seeded fast-check plans against RabbitMQ and MongoDB | `pnpm test:property` |
| Inbox membership, replay, amounts and access | Lean proofs, offline after the first Docker build | `pnpm proof:check` |
| Queue routing, projection lag, PDF generation or lost acknowledgements | Disposable MongoDB and broker namespaces with real transports | `pnpm test:system` |
| Documentation drift and package boundaries | Generator fixtures, static import checks and lint | `pnpm check` |
| All of the above | Start Compose and run the complete suite | `pnpm infra` then `pnpm verify` |

Tag tests for registered invariants with literal titles such as `test('[SCH-001 SCH-003] release the slot once', async (t) => { … })`. Keep tagged tests at file scope. Assert both the observable outcome and persisted side effects. An ID identifies intent. The reviewer checks whether the assertions prove the rule.

Use `apps/*/test/*.test.ts` for app tests and `test/*.test.ts` for integration. Use the existing [fixture](../../test/support.ts). Register cleanup before injecting faults. Avoid shared table truncation. Prefer condition-based waits with a deadline. Include at least one denied or conflicting path for access and state changes.

## Verification map

The baseline is [57a8266](https://github.com/GeekEast/nestjs-101/commit/57a8266). Each row identifies evidence for a particular business risk. It gives no percentage of code coverage.

| Scenario | Baseline | Executable evidence now |
|---|---|---|
| DTO validation | HTTP examples | [Unit tests](../../apps/api/test/edges.test.ts) for pagination, invalid dates and UTC grid |
| JWT guard | HTTP and session cases | [Guard unit test](../../apps/api/test/edges.test.ts) for expiry, clinic, roles and claims plus [HTTP denials](../../test/postgres.test.ts) |
| Transaction rollback | Covered | [SQL fault injection](../../test/postgres.test.ts) fails the outbox insert and checks five tables |
| Patient booking flow | Separate steps | [HTTP E2E](../../test/postgres.test.ts) discovers slots, books, moves, cancels and reads history on a loopback port |
| Multi-instance scheduling | Covered | [Two server races](../../test/postgres.test.ts) and [TLA+](../../formal/scheduling/Scheduling.tla) for both unique indexes |
| Outbox and Inbox | Fixed retries and TLC | [Generated retries](../../test/delivery.property.test.ts), [TLA+](../../formal/delivery/Delivery.tla) and [Lean](../../formal/lean/CareFlow.lean) for unique stored IDs |
| Worker crash | Covered | [Real child exits](../../test/crash-worker.ts) before and after Mongo commit, [system recovery](../../test/system.test.ts) and TLC crash cycles |
| Waiting room | Integration race and lost ACK | [TLA+](../../formal/waiting/Waiting.tla) checks one visit per ticket and prevents a stale ACK removing the next patient |
| Circuit breaker | Half-open and recovery tests | [Unit tests](../../apps/api/test/domain.test.ts) include late success. [TLA+](../../formal/breaker/Breaker.tla) checks cooldown and a single probe |
| Event replay | Sample streams and bad versions | [Generated histories](../../apps/api/test/domain.property.test.ts) check every snapshot split. Lean proves `replay_append` |
| Billing conservation | Invoice amount and payment race | [HTTP and SQL](../../test/postgres.test.ts) check immutable cents and one audit per transition. Lean proves `conservation` |
| Refund bound | Single successful refund | [Refund race](../../test/postgres.test.ts) rejects unpaid, repeated and unauthorized refunds. Lean proves `refund_bound` |
| Authorization policy | Endpoint denials | [Chart role and relationship matrix](../../apps/api/test/domain.property.test.ts), HTTP denials and Lean `chart_policy` |

The two additional protocol checks run separately with `pnpm model:check waiting` and `pnpm model:check breaker`. The former uses two matchers and two tickets with a fixed arrival order. Its negative controls disable ticket identity or delete the current head. The latter uses two callers and an abstract cooldown expiry. Its negative controls bypass the cooldown or allow concurrent probes. Both check safety. Neither proves fairness or latency.

The [Lean file](../../formal/lean/CareFlow.lean) checks mathematical models. Replay assumes the same deterministic transition function on both sides of a split. Billing uses one fixed amount in integer cents and a full refund. Chart access assumes authenticated identities and covers one chart policy. The proofs do not establish equivalence to TypeScript or storage semantics. The pinned Lean 4.10 image requires Linux AMD64 or emulation.
