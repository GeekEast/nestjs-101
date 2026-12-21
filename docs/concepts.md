# Decision index

Use the [labs](labs.md) for execution and [architecture](architecture.md) for the transaction and failure diagrams. Rows describe choices in this codebase. The last column marks where each choice stops paying for itself.

## 1–2 · A modular clinic under contention

Read [the module graph](../apps/api/src/app.module.ts), [directory](../apps/api/src/directory.ts), [DTOs](../apps/api/src/dto.ts), [HTTP setup](../apps/api/src/http.ts), [settings](../apps/api/src/settings.ts) and [schema](../apps/api/src/db/schema.ts).

| Concept | Pressure and timing | Implementation | Failure without it | Cost or alternative |
|---|---|---|---|---|
| Modules | Teams need an owner for each capability | Directory, scheduling and care export specific collaborators | Shared internals become implicit dependencies | Too many modules create circular imports. Group by capability |
| Controllers | HTTP concerns change independently of scheduling | AppointmentsController binds arguments and dispatches intent | HTTP details spread into business logic | A thin adapter suffices. Avoid a controller per use case |
| Services | Registration and profile policy have multiple callers | Directory owns account creation and scoped profile reads | Repeated checks diverge across routes | Keep deterministic calculations as functions |
| Providers | Connections and shared state need a lifetime | Nest creates Identity, database and relay instances | A session map per handler loses logins | Value objects need no container |
| Dependency injection | Constructors should declare dependencies | Nest resolves DataSource, Directory and buses | Manual construction can silently create duplicate clients | Direct arguments are clearer for pure logic |
| Custom providers | The application needs a persistence contract | `Appointments` binds to `SqlAppointments` with useClass | Handlers depend directly on ORM implementation | A repository suffices for directory CRUD |
| REST | Multiple clients share resource identities | Stable appointment URI plus explicit cancel and move actions | Generic status patches can bypass lifecycle rules | Extra action routes require conventions. Simple resources can use PATCH |
| DTOs | Input and persistence have different trust levels | PatientInput omits role, clinic and generated ID | Mass assignment could give a registrant extra authority | Avoid duplicating equivalent internal data shapes |
| Validation | Reject malformed data before database work | Decorators, whitelisting, strict unknown fields and UTC slot grid | Invalid dates and unrecognized fields reach handlers | Validation cannot arbitrate concurrent writers |
| Transformation | HTTP query values are strings | IntegerText converts digit-only page parameters | Valid pagination fails integer validation | Avoid broad coercion that converts booleans to numbers |
| Configuration | Modes have different dependencies | settings validates a named lab, secrets and ports at startup | A typo could accidentally enable anonymous access | Do not externalize invariant business rules as environment switches |
| Middleware | All requests need correlation, including rejected calls | Assign request ID and disable HTTP caching before routing | Client errors become harder to correlate | Middleware lacks handler-specific authorization metadata |
| Guards | Reject unauthorized calls before executing handlers | AccessGuard reads verified actor and reflected policy | Client-side restrictions are bypassable | Check record ownership at the use case or query boundary |
| Interceptors | Many handlers require timing | Timing wraps successful handler execution | Duplicated timers drift | This excludes guard time and failed requests. Measure end-to-end latency separately |
| Pipes | Normalize and reject per-argument input | ValidationPipe plus ParseUUIDPipe for path IDs | Bad identifiers can surface as SQL errors | Avoid remote work inside pipes |
| Exception filters | Clients need stable business errors | ClinicalErrors maps violations. SqlErrors maps known uniqueness failures | A contested slot becomes a generic 500 | Do not disguise every SQL failure as a scheduling conflict |
| Custom decorators | Repeating actor extraction and policies obscures intent | Current, Site, Public, Roles and Needs | Controllers repeatedly parse transport and permissions | Keep enforcement easy to locate in the guard |
| OpenAPI | Consumers need discoverable contracts | DTO metadata and appointment response models produce `/docs-json` | Clients infer shapes from examples | Schema annotations require maintenance. Check compatibility in CI before publishing |
| Swagger UI | Engineers need a manual probe | `/docs` exposes the active routes and auth schemes | Manual exploration requires a client collection | Protect interactive docs outside a local environment |
| PostgreSQL | Several replicas can offer the same slot | Partial unique indexes protect practitioner and patient time | Per-process checks permit simultaneous wins | Contended resources serialize. Use memory for the single-process comparison |
| TypeORM | Repetitive mapping and transaction context obscure intent | Entities and manager operations plus explicit SQL for facts and reports | Handwritten mapping spreads through services | Inspect generated SQL and use explicit queries where clarity wins |
| Transactions | Snapshots, facts, invoices, audit and delivery intent must agree | Writes share one transaction manager and row lock order | A failed operation can strand partial state | Long-held locks hurt throughput. No remote calls during commit |
| Migrations | Developers need reproducible schema and constraints | Two versioned migrations, automatic schema sync disabled | Local schemas diverge and races behave differently | Deployment order matters. Real upgrades need compatibility and backfill plans |
| Unit tests | Explore all terminal transitions and cooldown boundaries cheaply | [Domain tests](../apps/api/test/domain.test.ts) use pure functions and a fake clock | Rare edge cases depend on slow manual trials | Cannot validate provider wiring or SQL isolation |
| E2E tests | Infrastructure semantics decide correctness | [PostgreSQL](../test/postgres.test.ts) and [system](../test/system.test.ts) tests drive HTTP plus real stores and brokers | Correct mocks can hide broken constraints, cookies or acknowledgements | Higher setup cost. Reserve large matrices for smaller tests |

## 3–4 · Identity, scope and tenancy

Read [identity and guard](../apps/api/src/access/access.ts), [auth endpoints](../apps/api/src/access/auth.controller.ts), [clinic contexts](../apps/api/src/access/clinic.ts) and [configurable delivery](../apps/api/src/delivery/options.ts).

| Concept | Pressure and timing | Implementation | Failure without it | Cost or alternative |
|---|---|---|---|---|
| JWT | Patient clients present a portable signed identity | Short-lived bearer tokens carry clinic, role and grants | A caller could assert an arbitrary identity | Revocation lags until expiration without an online check |
| Sessions | A staff browser needs immediate local logout | Random HTTP-only cookie references an expiring server entry | Deleting the browser cookie alone leaves copied credentials active | In-memory state disappears on restart. Replicas need shared storage |
| RBAC | Broad actions follow job duties | Only an admin can register practitioners | Staff could grant clinical access by creating accounts | Exceptions create role explosion |
| Claims-based access | A route requires a specific capability | Needs consult, schedule, finance or audit, then record-level checks | Broad role checks allow accidental access across assignments | Currently grants derive from role at login. Dynamic grants require refresh and revocation |
| Multi-tenancy | Clinics share infrastructure but own independent data | Verified clinic, scoped queries, composite keys and namespaced worker data | Guessing a foreign ID could expose records | Query discipline is fragile. Consider database policies or dedicated databases at stronger isolation levels |
| Provider scopes | Shared infrastructure and request identity have different lifetimes | Singleton stores and identity service, per-request guard | Caching one user on a shared object can mix callers | Request scope propagates and increases allocations |
| Durable providers | Reuse bounded tenant policy across requests | ContextIdStrategy selects one subtree per known clinic. ClinicPolicy retains only a fee | Repeated policy creation for every request | A static map is cheaper for two fees. Avoid unbounded keys or retaining request data |
| Advanced DI | Interfaces vanish at runtime and integrations vary by lab | Abstract class token, SETTINGS symbol, options token and optional local projector | Conditional construction leaks into handlers | Prefer type injection for a single concrete dependency. Optional injection needs wiring tests |
| Dynamic modules | Enable a feature without loading unrelated infrastructure | AppModule.register chooses controllers and storage integrations | Every milestone would require all dependencies | Static module metadata is easier to reason about when wiring never varies |
| Configurable modules | Client and relay share transport settings | ConfigurableModuleBuilder generates DeliveryModule.register and its token | Each provider must find and validate connection options independently | A simple module factory is enough for one-off settings |
| Internationalization | Localize messages without breaking clients | Spanish-leading Accept-Language selects Spanish domain errors. Codes stay stable | Clients parse changing human text | Narrow dictionary omits full negotiation, plural forms and translated validator messages |

## 5–6 · Lifecycle and projections

Read [domain rules](../apps/api/src/appointments/domain.ts), [port](../apps/api/src/appointments/port.ts), [handlers](../apps/api/src/appointments/handlers.ts), [adapter](../apps/api/src/db/appointments.ts) and [projection](../packages/activity/src/index.ts).

| Concept | Pressure and timing | Implementation | Failure without it | Cost or alternative |
|---|---|---|---|---|
| N-tier | Predictable directory CRUD | Controller, Directory, ORM and PostgreSQL form logical layers | SQL and HTTP contracts become coupled | Pass-through layers add noise. Keep logical layers in one process initially |
| Hexagonal | Define who drives scheduling and who persists effects | HTTP and queue matching call an appointment port implemented by SQL | Infrastructure choices bleed into each caller | Test each adapter's semantics. Directory queries need fewer abstractions |
| Onion | Policy should survive a framework change | Inner transition and replay functions have no framework dependency | Lifecycle tests require a Nest container | Keep orchestration at the edge. Wrapping every datum adds cost |
| DDD | Visits, charts, availability and invoices have different invariants | Appointment identity and transitions, separate chart record, shared visit lock | A generic update allows invalid completion or late edits | Rich modeling is unnecessary for a display name |
| CQRS | Intent, history and list reads differ | ChangeAppointment command, AppointmentHistory query, direct list read | Generic status mutations obscure business intent | Extra handlers and dispatch cost. A direct service is fine for simple reads |
| Event sourcing | Reconstruct historical moves independently of current status | Appointment facts replay in version order. Synchronous snapshot supports constraints | Overwriting the slot destroys the move history | Requires event compatibility, replay and retention policy. Charts and invoices use current state |
| MongoDB | Patient activity needs a denormalized document view | One immutable activity document per event plus separate waiting entries | Every activity request would join the write model or require another projection | Another store adds operational load. PostgreSQL JSONB is viable at smaller scale |
| Mongoose | Worker needs explicit document shapes and indexes | Injected schemas declare clinic, patient, time and queue ordering | Persistence conventions drift between consumer and reader | Mapping adds overhead. Native queries may suffice for a small collection |
| Worker threads | CPU-bound PDF generation can block the event loop | A bounded [render job](../apps/api/src/care/pdf.worker.ts) receives an ID and document kinds | Heavy inline exports increase unrelated tail latency | Startup and cloning dominate tiny exports. Benchmark a pool before adopting one |

## 7–8 · Communication and partial failure

Read [relay](../apps/api/src/delivery/relay.ts), [RPC and matching](../apps/api/src/delivery/delivery.module.ts), [worker](../apps/worker/src/worker.module.ts), [waiting room](../apps/worker/src/waiting.ts) and [breaker](../apps/api/src/delivery/breaker.ts).

| Concept | Pressure and timing | Implementation | Failure without it | Cost or alternative |
|---|---|---|---|---|
| Service communication | Patient activity can scale and restart independently | Versioned subject and queue names with small JSON envelopes | Direct access to worker collections couples releases | Network failure modes favor a modular monolith until extraction pays |
| Request-response | Join and match callers need an immediate result | Bounded NATS requests for join, front, acknowledgement and timeline | Caller must poll for an answer | Timed-out mutations have ambiguous outcomes. Use durable work for notifications |
| NATS | Find one available responder without a host address | Core NATS subject and shared queue group | HTTP would require endpoint discovery and routing | No durable request backlog. HTTP is a reasonable single-service alternative |
| Event-driven architecture | Completing a consultation should survive a notification outage | Commit fact and let a projector react asynchronously | A mail outage could block care | Lag, tracing and ordering complicate debugging. Keep immediate invariants in SQL |
| RabbitMQ | Buffer work while consumers restart | Durable queue, persistent publishes, confirms, prefetch one and manual ack | Disconnected consumers can miss events | Broker operations and backlog management. Use a direct poller for low volume |
| Outbox | SQL commit and publish can fail independently | Transaction records event ID. Relay marks sent after confirmation | Crash after commit can silently lose a notification | Polling adds latency and duplicate publication. Skip for disposable telemetry |
| Inbox | Redelivery can repeat a side effect | Activity and simulated notification share event-ID upsert | A retry duplicates the notification | Requires retention and stable IDs. External email needs independent deduplication |
| Circuit breaker | Slow or offline RPC consumes repeated deadlines | Three failures open the local breaker. One recovery probe after 5 s | Every call incurs failure latency | Temporarily rejects healthy calls and shares fate across operations. Separate by dependency when needed |
| CAP theorem | A partition may separate a writer from the scheduling authority | No offline booking promise. Reachable activity can return stale data | Treating a stale copy as authoritative can double-book | CAP concerns partition behavior. It cannot size queues or explain every latency spike |
