# CareFlow · NestJS engineering lab

[Environment directory](docs/generated/environments.md) · [Software catalog](docs/generated/software-catalog.md) · [System dependencies](docs/generated/system-dependencies.md) · [Developer CLI](docs/runbooks/developer.md) · [API contracts](docs/engineering/api-design.md#cloud-contract-workflow)

Use `pnpm dev:links` for local, private Dev and published PR URLs. Run `pnpm dev:doctor` to diagnose Dev connectivity and workload readiness.

Run `pnpm dev:catalog` offline, `pnpm dev:status` for live workloads and `pnpm dev:release` to compare them with GitHub main. Run `pnpm api:generate` after changing the Cloud API.

A virtual clinic offers scheduled consultations and a shared waiting room. The hard part is preserving one appointment per slot, limiting chart access to the care relationship, and surviving a failed handoff between PostgreSQL and a worker.

**Synthetic records only.** No real patient data, clinical decisions, prescriptions, payments, claims, email or SMS. All clinical documents are explicitly marked invalid for clinical use.

## Shared engineering context

The [product roadmap](docs/product/roadmap.md) tracks implemented scope, deferred work and proposed next steps. The [progressive milestones](#progressive-milestones) below are the NestJS learning sequence.

Start with [CONTRIBUTING](CONTRIBUTING.md) or [AGENTS.md](AGENTS.md). Look up the [domain model](docs/domain/ontology.md), [rules and tests](docs/domain/business-rules.md), [event catalogue](docs/domain/event-catalog.md), [team conventions](docs/engineering/conventions.md) and [decision log](docs/decisions/README.md).

GitHub Actions provides a patch when generated documentation is stale on a pull request and opens a docs PR for drift on `main` after verification passes. Use `pnpm context:sync` for a local refresh or `pnpm context:check` to detect drift. [Context maintenance](docs/engineering/context.md) explains the workflow and what needs human review.

## Start with PostgreSQL

Try a [local video consultation](docs/runbooks/video.md) with `pnpm lab:video` and `pnpm dev:web`, or run `pnpm test:video` for a two-browser call with synthetic devices.

For [patient identity](docs/runbooks/web-delivery.md#patient-identity), run `pnpm lab:patient` and `pnpm dev:web` in separate terminals after installation. Open [the patient portal](http://127.0.0.1:5173/patient) on the printed Web port. Use fictional accounts and test passwords only. [Book and cancel a visit](docs/runbooks/web-delivery.md#patient-booking) with a published clinic slot. Then [check in and complete a synthetic consultation](docs/runbooks/web-delivery.md#consultation-waiting-room) in two tabs. [Review a patient summary and book a follow-up](docs/runbooks/web-delivery.md#visit-history-and-consultation-summary).

Explore the [design system](docs/engineering/design-system.md) with `pnpm storybook`. Run `pnpm dev:web` and open [the booking preview](http://127.0.0.1:5173/design.html) to try it with synthetic data and no backend.

To browse the running lab from React, start the lab below, then run `pnpm dev:web` in a second terminal. See [Web builds, deployment and CDN](docs/runbooks/web-delivery.md).

Use Docker Compose and the pnpm version specified by `packageManager` in [package.json](package.json). Run `pnpm --version` from the project root to confirm. The first install downloads the Node.js runtime pinned in the same file for workspace commands. Check it with `pnpm exec node --version`. The [Compose file](compose.yaml) pins the service images by digest.

From the project root run

```sh
pnpm install --frozen-lockfile
pnpm lab
```

This creates local secrets if needed, starts PostgreSQL, applies pending migrations and boots the sandbox API on [127.0.0.1:3100/docs](http://127.0.0.1:3100/docs). [OpenAPI JSON](http://127.0.0.1:3100/docs-json) reflects the selected lab. In a second terminal run

```sh
pnpm demo
pnpm reconcile
pnpm test:db
```

The demo creates a synthetic patient and practitioner, books a slot, deliberately gets a **409**, reschedules and cancels. On a fresh database reconciliation reports one appointment, three facts, three pending publications and no inconsistencies. Pending events drain in the timeline lab or a separate cloud database. The database suite drives two independent Nest app instances against one database.

## Monorepo

The [pnpm workspace](pnpm-workspace.yaml) has two runnable apps, two shared packages and a separate integration suite. The root owns the lockfile, dependency catalog, Compose stack, demo and local `.env`.

| Workspace | Owns |
|---|---|
| [@careflow/api](apps/api) | HTTP, authentication, scheduling, charts, billing, PostgreSQL migrations and outbox relay |
| [@careflow/contracts](packages/contracts/src/index.ts) | Shared event envelope and lifecycle kinds. No runtime dependencies |
| [@careflow/integration](test) | Tests using the exported application entry point and real infrastructure |

Run from the root. TypeScript project references compile each target's dependencies first, including on a clean checkout.

```sh
pnpm build
pnpm --filter @careflow/api build
pnpm --filter @careflow/integration test:system
```

Each project writes to its own `dist/`. Use `pnpm clean` to clear compiled output. The [workspace graph](docs/architecture.md#workspace-boundaries) explains the package dependencies. [Bazel](docs/engineering/bazel.md) builds the API and Web release layers. Use pnpm for local development. Try the [Bazel lab](docs/labs/bazel.md).

## Progressive milestones

Stop the API with Ctrl+C before switching modes. Each command builds TypeScript. Labs share migrations and one application graph with capabilities enabled incrementally. The anonymous `sandbox` tenant is separate from `north` and `south`. Protected labs carry their data forward.

| # | Launch | Probe from another terminal | Focus |
|---|---|---|---|
| 1 | `pnpm lab` | `pnpm demo` | Modular clinic, REST contract, DTOs and DI |
| 2 | Same server | `pnpm test:db` | Race two writers, test atomic rollback and inspect replay |
| 3 | `pnpm start secure` | `pnpm demo secure` | JWT, revocable sessions, ownership, audit |
| 4 | `pnpm start clinics` | `pnpm demo clinics south` | Tenant context, bounded provider reuse, internationalization |
| 5 | `pnpm start care` | `pnpm demo care` | Consultation invariants, CQRS, mock prescribing and billing |
| 6 | `pnpm start timeline` | `pnpm demo timeline` | Local SQL inbox and PDF worker thread |
| 7 | `pnpm infra` | `pnpm test:db` | Atomic waiting-room matching and shared sessions |
| 8 | Same stack | `pnpm test:system` and [outage drills](docs/labs.md#8-isolate-failures) | Breaker, retries, reconciliation and CAP |
| 9 | [Cloud lab](docs/cloud.md) | `pnpm cloud:check` | One image, SQS, TLS and rolling updates |
| 10 | [GitOps](docs/rehearsal.md#10-gitops) | `pnpm cloud:gitops` | Argo CD, drift, PreSync failure and rollback |
| 11 | [Observability](docs/rehearsal.md#11-observe-a-booking) | `pnpm cloud:observe` | OpenTelemetry, Grafana, Prometheus and Tempo |
| 12 | [Security](docs/rehearsal.md#12-infrastructure-and-image-security) | `pnpm cloud:security` | Secrets, images, Terraform and Kubernetes |
| 13 | [Recovery](docs/rehearsal.md#13-availability-and-restore) | `pnpm cloud:drills` | Toxiproxy, queue failure, overload and SQL restore |
| 14 | [Capacity](docs/rehearsal.md#14-measure-contention) | `pnpm cloud:load spike` | k6 contention, load, stress and soak |
| 15 | [Pre-account checklist](docs/runbooks/sandbox.md) | `pnpm cloud:rehearse` | Combined rehearsal, budget and infrastructure review |

Step 6 needs only the migrated PostgreSQL database. Steps 7–14 use isolated fixtures. The combined rehearsal needs no AWS account. The optional `pnpm intro` + `pnpm demo intro` comparison is a two-module in-memory implementation. It loses all state on restart.

## Reading order

1. [Architecture and failure boundaries](docs/architecture.md) covers invariants, sequence diagrams, alternatives and limits.
2. [Hands-on labs](docs/labs.md) gives reproducible experiments and extension problems with acceptance criteria.
3. [Concept index](docs/concepts.md) maps each NestJS and architecture topic to a decision, code, failure mode and trade-off.

## Checks

| Command | Dependencies | Coverage |
|---|---|---|
| `pnpm language:check` | Node and Git | English-only script checks on tracked paths and text |
| `pnpm check` | Node | Language policy, context freshness, links, generator tests, workspace boundaries, ESLint and formatting |
| `pnpm test` | Node | Domain, breaker, config, in-process HTTP and validation |
| `pnpm test:db` | Compose PostgreSQL | Races, rollback, tenant boundaries, state transitions and drift |
| `pnpm test:system` | Full Compose stack | SQL timeline, PDF page count, AWS Emulator, visibility timeout, worker exits and dead-letter handling |
| `pnpm test:property` | Compose PostgreSQL | Generated delivery schedules and a shrinking demo using real Outbox events |
| `pnpm model:check` | Docker | TLA+ checks for scheduling, delivery, waiting-room matching, circuit breaking and preview release records |
| `pnpm proof:check` | Docker with Linux AMD64 support | Lean 4 proofs for the inbox, replay, billing and chart authorization |
| `pnpm infra` then `pnpm verify` | Docker with Linux AMD64 support | App suites, model checking, proofs and strict TypeScript build |
| `pnpm reconcile` | Migrated PostgreSQL | Read-only snapshot comparison. Exits nonzero on inconsistencies |

`pnpm infra` builds the [AWS Emulator image](infra/local/emulator/Dockerfile) locally. Docker must support Linux AMD64. The first build downloads a large package. The PostgreSQL-only labs skip that build. See [local AWS testing](docs/cloud.md#local-aws-testing).

Tests use randomly named disposable databases and queues against the fixed Compose loopback ports. They ignore application connection overrides. `pnpm reconcile` uses the application's `DATABASE_URL`. No foreground API is required to run tests.

See the [verification map](docs/engineering/testing.md) and [one event, three verification methods](docs/labs/verification.md).

## Local boundaries

- Default HTTP port 3100. PostgreSQL 15432, AWS Emulator HTTPS 9297. `docker compose --profile labs down` removes containers and preserves named volumes.
- `pnpm run setup` keeps an existing `.env`. Local staff credentials are shared across the two demo sites. Use [the account matrix](docs/labs.md#3-test-identity-and-object-access) to log in. Local host labs listen on loopback. The cloud profile binds on all interfaces inside its pod. Do not expose the stack.
- Fixed half-hour slots, simplified identity, no clinical integrations, no admission checks against wall clock and no compliance claim. See [design limits](docs/architecture.md#production-gaps).

### P0-23 · Patient notifications

Run the [self-hosted Temporal and Mailpit lab](docs/runbooks/notifications.md) to watch a booking survive a worker restart, change its reminder deadlines and inspect synthetic delivery history. See [ADR 0050](docs/decisions/0050-temporal-notifications.md) for the orchestration and hosting defaults.
