# CareFlow · NestJS engineering lab

A virtual clinic offers scheduled consultations and a shared waiting room. The hard part is preserving one appointment per slot, limiting chart access to the care relationship, and surviving a failed handoff between PostgreSQL and a worker.

**Synthetic records only.** No real patient data, clinical decisions, prescriptions, payments, claims, email or SMS. All clinical documents are explicitly marked invalid for clinical use.

## Shared engineering context

Start with [CONTRIBUTING](CONTRIBUTING.md) or [AGENTS.md](AGENTS.md). Look up the [domain model](docs/domain/ontology.md), [rules and tests](docs/domain/business-rules.md), [event catalogue](docs/domain/event-catalog.md), [team conventions](docs/engineering/conventions.md) and [decision log](docs/decisions/README.md).

GitHub Actions provides a patch when generated documentation is stale on a pull request and opens a docs PR for drift on `main` after verification passes. Use `pnpm context:sync` for a local refresh or `pnpm context:check` to detect drift. [Context maintenance](docs/engineering/context.md) explains the workflow and what needs human review.

## Start with PostgreSQL

Use Docker Compose and the pnpm version specified by `packageManager` in [package.json](package.json). Run `pnpm --version` from the project root to confirm. The first install downloads the Node.js runtime pinned in the same file for workspace commands. Check it with `pnpm exec node --version`. The [Compose file](compose.yaml) pins the service images by digest.

From the project root run

```sh
pnpm install --frozen-lockfile
pnpm lab
```

This creates local secrets if needed, starts PostgreSQL, runs both migrations and boots the sandbox API on [127.0.0.1:3100/docs](http://127.0.0.1:3100/docs). [OpenAPI JSON](http://127.0.0.1:3100/docs-json) reflects the selected lab. In a second terminal run

```sh
pnpm demo
pnpm reconcile
pnpm test:db
```

The demo creates a synthetic patient and practitioner, books a slot, deliberately gets a **409**, reschedules and cancels. On a fresh database reconciliation reports one appointment, three facts, three pending publications and no inconsistencies. Pending events drain in the timeline or distributed lab. The database suite drives two independent Nest app instances against one database.

## Monorepo

The [pnpm workspace](pnpm-workspace.yaml) has two runnable apps, two shared packages and a separate integration suite. The root owns the lockfile, dependency catalog, Compose stack, demo and local `.env`.

| Workspace | Owns |
|---|---|
| [@careflow/api](apps/api) | HTTP, authentication, scheduling, charts, billing, PostgreSQL migrations and outbox relay |
| [@careflow/worker](apps/worker) | RabbitMQ consumer, NATS responder and MongoDB waiting room |
| [@careflow/contracts](packages/contracts/src/index.ts) | Shared event envelope, message types, queue and subject names. No runtime dependencies |
| [@careflow/activity](packages/activity/src/index.ts) | MongoDB projection reused by the local timeline lab and the distributed worker |
| [@careflow/integration](test) | Cross-app tests using the exported app entry points and real infrastructure |

Run from the root. TypeScript project references compile each target's dependencies first, including on a clean checkout.

```sh
pnpm build
pnpm --filter @careflow/api build
pnpm --filter @careflow/worker test
pnpm --filter @careflow/integration test:system
```

Each project writes to its own `dist/`. Use `pnpm clean` to clear compiled output. The [workspace graph](docs/architecture.md#workspace-boundaries) explains the package dependencies.

## Progressive milestones

Stop the API with Ctrl+C before switching modes. Each command builds TypeScript. Labs share migrations and one application graph with capabilities enabled incrementally. The anonymous `sandbox` tenant is separate from `north` and `south`. Protected labs carry their data forward.

| # | Launch | Probe from another terminal | Focus |
|---|---|---|---|
| 1 | `pnpm lab` | `pnpm demo` | Modular clinic, REST contract, DTOs and DI |
| 2 | Same server | `pnpm test:db` | Race two writers, test atomic rollback and inspect replay |
| 3 | `pnpm start secure` | `pnpm demo secure` | JWT, revocable sessions, ownership, audit |
| 4 | `pnpm start clinics` | `pnpm demo clinics south` | Tenant context, bounded provider reuse, internationalization |
| 5 | `pnpm start care` | `pnpm demo care` | Consultation invariants, CQRS, mock prescribing and billing |
| 6 | Start MongoDB, then `pnpm start timeline` | `pnpm demo timeline` | Local outbox projection, MongoDB and PDF worker thread |
| 7 | `pnpm infra`, then `pnpm start distributed` | `pnpm worker`, then `pnpm demo distributed` in a third terminal | RabbitMQ, NATS, waiting room and duplicate delivery |
| 8 | Same stack | `pnpm test:system` and [outage drills](docs/labs.md#8-isolate-failures) | Breaker, retries, reconciliation and CAP |

For step 6 run `docker compose --profile distributed up -d --wait mongo`. To jump to step 7 on a fresh checkout run `pnpm run setup`, `pnpm infra` and `pnpm migrate` first. Compose owns the dependencies and pnpm runs the API and worker on the host. The optional `pnpm intro` + `pnpm demo intro` comparison is a two-module in-memory implementation. It loses all state on restart.

## Reading order

1. [Architecture and failure boundaries](docs/architecture.md) covers invariants, sequence diagrams, alternatives and limits.
2. [Hands-on labs](docs/labs.md) gives reproducible experiments and extension problems with acceptance criteria.
3. [Concept index](docs/concepts.md) maps each NestJS and architecture topic to a decision, code, failure mode and trade-off.

## Checks

| Command | Dependencies | Coverage |
|---|---|---|
| `pnpm check` | Node | Context freshness, links, generator tests, workspace boundaries, ESLint and formatting |
| `pnpm test` | Node | Domain, breaker, config, in-process HTTP and worker message validation |
| `pnpm test:db` | Compose PostgreSQL | Races, rollback, tenant boundaries, state transitions and drift |
| `pnpm test:system` | Full Compose stack | MongoDB, PDF page count, real messaging, outage and recovery windows |
| `pnpm test:property` | Full Compose stack | Generated delivery schedules and a shrinking demo using real Outbox events |
| `pnpm model:check` | Docker | TLA+ checks for scheduling, delivery, waiting-room matching and circuit breaking |
| `pnpm proof:check` | Docker with Linux AMD64 support | Lean 4 proofs for the inbox, replay, billing and chart authorization |
| `pnpm infra` then `pnpm verify` | Docker with Linux AMD64 support | All suites, model checking, proofs and strict TypeScript build |
| `pnpm reconcile` | Migrated PostgreSQL | Read-only snapshot comparison. Exits nonzero on inconsistencies |

Tests use randomly named disposable databases, queues and subjects against the fixed Compose loopback ports. They ignore application connection overrides. `pnpm reconcile` uses the application's `DATABASE_URL`. No foreground API is required to run tests.

See the [13-scenario verification map](docs/engineering/testing.md) and [中文演示：同一条消息，三种验证方法](docs/labs/verification.zh-CN.md).

## Local boundaries

- Default HTTP port 3100. PostgreSQL 15432, MongoDB 37017, RabbitMQ 15673 and NATS 14222. `docker compose --profile distributed down` removes containers and preserves named volumes.
- `pnpm run setup` keeps an existing `.env`. Local staff credentials are shared across the two demo sites. Use [the account matrix](docs/labs.md#3-test-identity-and-object-access) to log in. The API listens on loopback. Do not expose the stack.
- Fixed half-hour slots, simplified identity, no clinical integrations, no admission checks against wall clock and no compliance claim. See [design limits](docs/architecture.md#production-gaps).
