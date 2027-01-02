# Architecture · where correctness lives

[Composition root](../apps/api/src/app.module.ts) · [Schema](../apps/api/src/db/schema.ts) · [Transaction](../apps/api/src/db/appointments.ts) · [Tests](../test/postgres.test.ts)

## Workspace boundaries

The [Web workspace](../apps/web) uses a browser-only client to read the API contract and manage patient identity. Nginx serves the [three portal entry points](decisions/0060-portal-applications.md) independently of NestJS. Dev and private Preview release the three portals separately. Local labs keep a combined build. API, migrations, relay and worker still share one backend release. See [delivery boundaries](decisions/0015-web-delivery.md) and [the rollout diagram](runbooks/web-delivery.md).

The [generated workspace graph](generated/workspaces.md) shows internal package dependencies. The integration suite uses the public app entry point. See the [decision log](decisions/README.md) for alternatives and review triggers.

The [contract](../packages/contracts/src/index.ts) describes persisted facts. The cloud queue carries a UUID. The [consumer](../apps/api/src/cloud/delivery.ts) checks its format and existence before accepting it. Both profiles read activity from the same SQL schema, scoped to the patient and clinic.

Use `workspace:*` for internal dependencies and add the corresponding TypeScript project reference. Dependencies shared across projects take versions from the [pnpm catalog](../pnpm-workspace.yaml). The root [solution](../tsconfig.json) builds all projects with `tsc -b`. Package exports resolve to compiled JavaScript and declarations, so Node and the compiler use the same boundaries.

## Service catalogue

The [catalogue](decisions/0034-hybrid-catalogue.md) reads organization metadata, services and eligible sites in one SQL statement using the authenticated clinic key. A location has no identity or scheduling authority. An empty list means no active options. A missing organization returns 503. Neither condition changes existing bookings or their replay. [Hybrid scheduling](decisions/0035-hybrid-booking.md) checks the offered option and reviewed terms under the slot lock. A catalogue change invalidates a stale quote. The first fact freezes the service, mode, site and fee for replay and invoicing.

## Portal session boundary

[Three standalone portals](decisions/0060-portal-applications.md) share [one identity service](decisions/0023-portal-sessions.md). A client selects a portal, the guard checks the verified role and the repository still enforces clinic and assignment. Only the matching session is revoked. The [authorization module](decisions/0062-platform-authorization.md) projects explicit memberships and checks named operations in process. The [permission projection](decisions/0063-authorization-projection.md) has its own PostgreSQL receipts and Temporal worker. The [local enforcement lab](decisions/0066-authorization-enforcement.md) also requires SpiceDB for Support operations and cross-clinic disclosures. A graph outage blocks those checks. [Private Dev](decisions/0067-dev-authorization.md) enables these checks after projection catches up. Preview and ordinary local startup stay independent.

```mermaid
flowchart LR
  P[Dev patient host] --> PW[Patient Nginx] --> D[Dev Nest API]
  C[Dev clinician host] --> CW[Clinician Nginx] --> D
  S[Dev support host] --> SW[Support Nginx] --> D
  R[One preview host per PR] --> E[Preview edge]
  E -->|portal paths| W[Three PR portal services]
  E -->|API requests| A[PR Nest API]
  D --> DS[(Dev sessions)]
  A --> T[(Disposable sessions)]
```

The [portal](runbooks/product-acceptance.md#patient-identity) uses the existing protected clinic labs. [Sign-in](decisions/0064-clinic-free-sign-in.md) resolves an eligible membership or a restricted profile. A new patient enters a clinic after confirming the service. Staff can switch among authorized workplaces. A lost response must not cause an automatic replay of registration. The browser sends its HttpOnly cookie to the same origin, then reads `GET /auth/session` after sign-in, reload and return to the tab. The guard resolves the digest, checks expiry and verifies the selected clinic. A member response includes ID, clinic, role, display name, handle, eligible clinics and a fixed expiry. A pre-membership response contains only ID, name and expiry. It excludes the cookie, claims, credentials and intake data.

JWT clients keep their existing endpoints. A bearer token alone cannot restore a browser session. Sign-out revokes the current digest before clearing the cookie. A failed request hides the account and offers a retry. Cross-tab notifications contain no identity and only trigger a fresh server check. Browser timers support presentation. PostgreSQL decides expiry. See [replica tests](../test/cloud.test.ts).

[Hosted login](runbooks/hosted-login.md#patient-self-service) authenticates the user. CareFlow owns memberships, role checks and revocable SQL sessions. For a new patient, confirming a display name creates a [restricted profile](../apps/api/src/access/oidc.controller.ts). Confirming a provider and the service terms [opens membership](../apps/api/src/access/workspaces.ts) and an empty clinic record. Booking an opening is a separate command.

## Returning patients

The [record module](../apps/api/src/medical-records) runs in the API. The UI sends an appointment ID for a clinician. The service derives the patient from that locked appointment. A patient session supplies its own membership. No endpoint accepts an arbitrary patient lookup.

```mermaid
flowchart LR
  Encounter[Assigned active consultation] --> Access[Record access]
  Patient[Patient session] --> Access
  Access --> Local[Clinic member and record]
  Local --> History[Entry revisions and published summaries]
  Local --> Consent{Other clinic grants access?}
  Consent -->|Treating clinician only| Facts[Confirmed active entries]
  Access --> Audit[Transaction audit]
```

Reads and changes fail closed if audit fails. The clinician overview refreshes every 15 seconds while visible. A revocation blocks subsequent reads at the source. It cannot retract an earlier response. Clinical data stays out of messages, logs and AI prompts. Keep the [existing chart guard](decisions/0024-visit-summary.md) independent of [record access](decisions/0048-medical-records.md).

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

**Change axis.** Hexagonal architecture explains who drives the operation and who implements persistence. Onion architecture explains the inward source dependencies. Neither requires deploying the domain separately. [Application handlers](decisions/0058-application-use-cases.md) separate intent and reads in one process. The portals share scheduling commands, while queries return purpose-specific views. The patient activity view uses a separate inbox table in the same database.

| Invariant | Authority | Contention behavior |
|---|---|---|
| A practitioner has one slot per half-hour | Unique clinic, practitioner and start time plus UTC grid check | Duplicate publication returns 409 |
| Active visits require published slots | [Publication foreign key](decisions/0003-postgresql.md) and clinician-scoped writes | A stale booking, move or withdrawal loses with 409. The cancelled appointment retains its original slot. |
| A non-cancelled visit owns its slot | Partial unique index `one_per_slot` | The competing insert waits on the unique key and loses if the winner commits |
| A patient has one visit per start time per clinic | Partial unique index `one_per_patient` | A different practitioner does not bypass it |
| Rescheduling preserves identity | Locked visit and immutable practitioner in [apply](../apps/api/src/appointments/domain.ts) | The old slot is freed only when the update commits |
| Late edits cannot cross completion | All chart writers and lifecycle commands take the visit row lock first | Completion checks the [reviewed draft](decisions/0024-visit-summary.md), notes and pending requests. A stale review or later edit gets 409 |
| Completion creates one invoice | Same transaction and invoice primary key | Failed completion rolls back. [Patient retries](decisions/0031-patient-payments.md) lock the owned invoice. Staff payments and refunds use conditional updates |
| An actor cannot choose a tenant by header alone | Guard compares requested clinic to verified identity, then scoped lookups and composite foreign keys | Wrong tenant header gives 403. Out-of-scope appointment ID gives 404 |

Fixed starts reduce overlap detection to equality. Variable-duration visits would need range overlap protection. The patient portal submits the reviewed appointment version with a reschedule. The transaction checks it after locking and authorizing the visit. Two moves from the same version cannot both commit. Legacy clients that omit the version retain serialized last-write behavior.

The [offline rehearsal](rehearsal.md) exercises the delivery boundary through Argo CD and SQS. Nullable Outbox trace context and timestamps provide operational evidence. They do not participate in publication, receipt identity or authorization.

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
 A[Nest API] -->|commit| P[(PostgreSQL)]
 P -->|timeline lab| M[Local relay] -->|commit receipt and sent marker| P
 P -->|cloud lease| R[Relay] -->|event ID| Q[SQS Standard]
 Q --> W[Worker] -->|insert receipt| P
 Q -->|failed attempts| F[Dead-letter queue]
```

The cloud backend shares one schema, repository, release and image across its process roles. The relay and worker run the same application with different entry points. The timeline lab is a separate deployment option. Never point both relays at one database because they share `sent_at`. See [deployment](cloud.md).

| Failure window | Observation | Recovery |
|---|---|---|
| SQL commit, no send | Pending row | Claim outside the booking transaction. A failed send leaves a 30-second lease |
| Old publisher returns after takeover | Two sends are possible | Only the current token can set `sent_at` |
| Worker dies before commit | No timeline entry | Visibility timeout permits retry |
| Worker dies after commit | Lost delete | Unique SQL receipt absorbs duplicates |
| Bad ID or sustained failure | Message reaches DLQ | Inspect before controlled redrive. See [runbook](runbooks/delivery.md) |
| Timeline query failure | Requests fail with 503 | After three failures the breaker waits five seconds before allowing one probe |

A patient can join once per clinic. Practitioners may select the same earliest visible ticket by sequence. The booking transaction must delete exactly that ticket and insert a visit with its UUID. Conflicts roll everything back. A lost HTTP response is ambiguous. Check visit history before retrying a match, since a new request can select the next patient. An incompatible head can block the queue.

### CAP reasoning

During a partition, linearizable operations and successful responses from every reachable replica can conflict. A disconnected API cannot promise the last slot without the inventory authority. The system fails that write. If PostgreSQL is unreachable, both booking and timeline reads fail. If only SQS is unreachable, booking can continue and the timeline can omit recent visits. Normal projection lag also happens without a partition. A 503 from an unavailable responder is different from a successful stale read. These single-node containers demonstrate application choices, not replicated consensus.

## Production gaps

- Use synthetic data only. Notifications stay in the [demo mail sink](runbooks/notifications.md). The [speech and notes exercise](runbooks/video.md) can contact external providers with consent. Real external side effects need a provider idempotency strategy and reconciliation. Nest binds one payment provider at startup. Local exercises and Preview simulate payments by default. [Stripe Sandbox](decisions/0033-payment-provider.md) uses a signed webhook in the local exercise. [Private Dev](runbooks/operations.md#private-dev-payments) checks existing sessions from the API, even when the browser is closed.
- Application-scoped tenancy, shared demo staff secrets, local HTTP, SQL sessions and limited audit coverage. Activity includes pseudonymous IDs and times. Audit includes successful chart/profile reads and workflow changes. Neither is a comprehensive access log.
- [Appointment retries](decisions/0055-request-reliability.md) support a key. Other HTTP writes require their own recovery policy. The queue token covers only waiting-room assignment. No automatic repair, stream upcasting or guaranteed message order. Queue retention is finite.
- A patient may check in early for the exercises. The assigned doctor can then call and start a future visit. See [the arrival protocol](decisions/0003-postgresql.md#scheduled-arrivals). Past completed relationships retain profile access in this model. Review both policies before expanding the domain.

## Follow-up and recall

A [return plan](decisions/0070-follow-up-recall.md) can exist without a future slot. Request it inside consultation completion. The appointment transaction locks the plan when attaching, moving, cancelling or completing a linked visit. Contact outcomes use the same lock and a reviewed revision. Only the booking participant can publish a patient decline directly. Reception records a reported decision through its separate portal. The clinician owns plan changes.

PostgreSQL owns overdue and callback visibility. The notification worker periodically claims open, due plans and creates deduplicated receipts against the completed visit. Routing and delivery preferences are checked before email reservation. When the worker is offline, plans stay actionable and the next scan catches up. The existing appointment signal protocol and event schema are unchanged.

## Appointment notification boundary

```mermaid
flowchart LR
  S[Scheduling transaction] --> F[Versioned facts and audit]
  S --> A[Activity outbox]
  A --> Q[SQS inbox and timeline]
  S --> N[Notification intent]
  N --> R[Leased relay]
  R --> T[Temporal signal and timers]
  T --> C[Activity checks current visit and preferences]
  F --> C
  C --> P[Patient notification and read state]
  P --> M[Reserved Mailpit capture]
```

The independent relay recovers a lost acknowledgement by lease expiry. Scheduling never waits for either destination. The reservation transaction locks the appointment before accepting an effect. Reminders for an old version, a started visit or an expired window are suppressed. The clinic and patient scope each receipt. [ADR 0050](decisions/0050-temporal-notifications.md) and [failure exercises](runbooks/notifications.md) cover replay and ambiguous external outcomes.

### Optional private workflow platform

```mermaid
flowchart LR
  API[Nest API replicas] -->|mutual TLS| GW[Private workflow gateway]
  GW --> Server[Temporal Server]
  Server -->|TLS| SQL[(History and visibility databases)]
  GW --> Mail[Mailpit capture]
  API -->|one scheduled Activity| DB[(Claim pending invoices)]
  API -->|retrieve existing sessions| Test[Stripe Sandbox]
  Ops[Tailscale operator access] --> UI[Temporal UI and Mailpit reader]
```

The API runs the worker with its existing identity. Booking eligibility and settlement remain SQL decisions. A [separate activation](runbooks/durable-workflows.md) selects the persistent server and replaces the legacy API interval. Local and Preview continue to use their isolated services.

## Support workspace

The [Support controller](../apps/api/src/support/controller.ts) requires a dedicated portal session. Its day book, queue and patient detail read the current clinic directly from PostgreSQL. [Delegated changes](decisions/0054-support-portal.md) run through the existing writers. A concurrent arrival can leave the appointment version unchanged, so a staff move or cancellation checks both version and arrival under the visit lock. A failed response requires a fresh read. A missing delivery receipt never proves an email was unsent.
## Released appointments

Scheduling owns [the cancellation list](decisions/0080-cancellation-offers.md). The slot lock orders release, handoff, confirmation and withdrawal. A partial unique index protects one current offer per slot and another protects one active request per patient and clinic. Confirm through the standard appointment transaction. No portal, reminder or staff action can convert a hold into a visit on the patient's behalf.

```mermaid
sequenceDiagram
  participant A as Existing patient
  participant DB as Scheduling transaction
  participant B as Waiting patient
  participant T as Temporal sweep
  B->>DB: Join for one option and time range
  A->>DB: Cancel or move
  DB->>DB: Lock slot and offer to first eligible request
  B->>DB: Read current offer
  alt Confirm before deadline
    B->>DB: Accept reviewed quote and offer ID
    DB->>DB: Consume offer and commit visit with outbox
  else Expiry
    T->>DB: Recheck due rows after expiry
    DB->>DB: Hand off within grace or release to public
  end
```
