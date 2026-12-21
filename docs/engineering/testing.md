# Testing strategy

| Risk | Smallest useful check | Command |
|---|---|---|
| Domain transitions, credential configuration, envelope validation | Node tests with literal fixtures and controlled clocks | `pnpm test` |
| Assignment, constraints, rollback and concurrent writes | Two Nest application instances and a real PostgreSQL database | `pnpm test:db` |
| Interleavings of simultaneous bookings | [TLA+ scheduling model](../../formal/scheduling/README.md) with each uniqueness constraint disabled in turn | `pnpm model:check` |
| Crash windows and duplicate delivery | [TLA+ delivery model](../../formal/delivery/README.md) with safety, recovery and counterexample checks | `pnpm model:check delivery` |
| Queue routing, projection lag, PDF generation or lost acknowledgements | Disposable MongoDB and broker namespaces with real transports | `pnpm test:system` |
| Documentation drift and package boundaries | Generator fixtures, static import checks and lint | `pnpm check` |
| All of the above | Start Compose and run the complete suite | `pnpm infra` then `pnpm verify` |

Tag tests for registered invariants with literal titles such as `test('[SCH-001 SCH-003] release the slot once', async (t) => { … })`. Keep tagged tests at file scope. Assert both the observable outcome and persisted side effects. An ID identifies intent. The reviewer checks whether the assertions prove the rule.

Use `apps/*/test/*.test.ts` for app tests and `test/*.test.ts` for integration. Use the existing [fixture](../../test/support.ts). Register cleanup before injecting faults. Avoid shared table truncation. Prefer condition-based waits with a deadline. Include at least one denied or conflicting path for access and state changes.
