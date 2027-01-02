# CareFlow roadmap

[Product](#product) · [P2.1 delivery](#p21-delivery) · [Engineering Foundation](#engineering-foundation) · [Engineering findings](#engineering-audit-findings) · [Design & UX](#design--ux) · [Next stages](#proposed-sequence)

CareFlow is an online-first clinic with video and in-person consultations. A patient can book a Phone slot. Calling a mobile number from CareFlow remains deferred.

**Implemented** means the linked change landed for the stated lab scope. Track Preview acceptance, Dev verification and user sign-off separately in the [feature PR](../engineering/conventions.md#product-feature-acceptance). **Deferred** records a paused outcome. **Proposed** items await a product decision. Use **In progress** once work starts.

[Portal navigation](../decisions/0056-portal-navigation.md) keeps the verified workspace in place across Patient, Clinician and Support sections on desktop and mobile. [#199](https://github.com/GeekEast/nestjs-101/pull/199)

## Product

### P0 · From booking to payment

| ID | Capability | Status | Scope and evidence |
|---|---|---|---|
| P0-01 | Patient identity | Implemented | Register locally or in Preview. [Hosted enrollment](../decisions/0057-patient-onboarding.md) supports [Google-only patient sign-in](../decisions/0059-patient-provider.md) and first profile setup. Staff mappings remain explicit. [#196](https://github.com/GeekEast/nestjs-101/pull/196), [#43](https://github.com/GeekEast/nestjs-101/pull/43) |
| P0-02 | Booking | Implemented | Find an opening, choose a clinician, book and cancel. Replay a keyed command safely and reject a stale conditional cancellation. [#196](https://github.com/GeekEast/nestjs-101/pull/196), [#47](https://github.com/GeekEast/nestjs-101/pull/47) |
| P0-03 | Clinician availability | Implemented | Publish and withdraw appointment times. [#50](https://github.com/GeekEast/nestjs-101/pull/50) |
| P0-04 | Rescheduling | Implemented | Move a visit with the same clinician, check the reviewed version and keep portal sessions separate. [#196](https://github.com/GeekEast/nestjs-101/pull/196), [#56](https://github.com/GeekEast/nestjs-101/pull/56), [#59](https://github.com/GeekEast/nestjs-101/pull/59) |
| P0-05 | Waiting room | Implemented | Check in, call the patient and start a visit. [#64](https://github.com/GeekEast/nestjs-101/pull/64) |
| P0-06 | Visit history | Implemented | Publish the reviewed summary and follow-up instructions at completion. [#67](https://github.com/GeekEast/nestjs-101/pull/67) |
| P0-07 | Intake | Implemented | Share pre-visit answers with the assigned clinician. [#71](https://github.com/GeekEast/nestjs-101/pull/71) |
| P0-08 | Prescription requests | Implemented | Record a request and clinical decision in the synthetic lab. [#74](https://github.com/GeekEast/nestjs-101/pull/74) |
| P0-09 | Patient billing | Implemented | View invoices and simulate payment. [#107](https://github.com/GeekEast/nestjs-101/pull/107) |
| P0-10 | Stripe Sandbox | Implemented | Dev uses hosted test checkout. Local and Preview default to simulation. [#110](https://github.com/GeekEast/nestjs-101/pull/110), [#116](https://github.com/GeekEast/nestjs-101/pull/116) |
| P0-11 | Hybrid catalogue | Implemented | Separate clinics, physical practices, services and modes. [#119](https://github.com/GeekEast/nestjs-101/pull/119) |
| P0-12 | Hybrid scheduling | Implemented | Share slot capacity across modes and preserve agreed terms. [#122](https://github.com/GeekEast/nestjs-101/pull/122) |
| P0-13 | Practice discovery | Implemented | Find a suitable location for an in-person visit. [#125](https://github.com/GeekEast/nestjs-101/pull/125) |
| P0-14 | Video visits | Implemented | Use [self-hosted LiveKit](../decisions/0037-video-consultations.md) locally and in private Dev. [#130](https://github.com/GeekEast/nestjs-101/pull/130), [#135](https://github.com/GeekEast/nestjs-101/pull/135) |
| P0-15 | Scribe consent | Implemented | Request, decline or revoke permission for a single visit. [#138](https://github.com/GeekEast/nestjs-101/pull/138) |
| P0-16 | Live transcription and notes | Implemented | Transcribe consenting video visits and prepare drafts for review. [#143](https://github.com/GeekEast/nestjs-101/pull/143), [#150](https://github.com/GeekEast/nestjs-101/pull/150) |
| P0-17 | Phone consultation | Deferred | [Scheduling](../decisions/0035-hybrid-booking.md) supports Phone. Resume when a test number and outbound calling path are available. Verify answer, no answer and hang-up before enabling dialling. |
| P0-18 | In-person scribe | Implemented | Obtain separate consent and distinguish speakers on one microphone in Dev. Clinicians confirm roles. [#153](https://github.com/GeekEast/nestjs-101/pull/153) |
| P0-19 | Custom note templates | Implemented | Use SOAP by default or edit a private free-text template. [#156](https://github.com/GeekEast/nestjs-101/pull/156) |
| P0-20 | AI notes quality | Implemented | Correct speech, attribute turns and inspect evidence. [Synthetic evaluations](../engineering/clinical-note-evals.md#p0-20-findings-and-release-boundary) still show errors in allergies and medicines. [#162](https://github.com/GeekEast/nestjs-101/pull/162) |
| P0-21 | Clinical workspace | Implemented | Switch between Split view, Video focus and Chart focus during a video consultation. [#160](https://github.com/GeekEast/nestjs-101/pull/160) |
| P0-22 | Patient medical record | Implemented | Review clinic history and grant or revoke [limited sharing](../decisions/0048-medical-records.md). [#163](https://github.com/GeekEast/nestjs-101/pull/163) |
| P0-23 | Notifications | Implemented | [A–F](../decisions/0050-temporal-notifications.md) cover booking changes, pre-visit reminders and captured mail. [G–H](../decisions/0053-persistent-workflows.md) add persistent Dev workflows and Stripe reconciliation. [#173](https://github.com/GeekEast/nestjs-101/pull/173), [#183](https://github.com/GeekEast/nestjs-101/pull/183) |
| P0-24 | Support portal | Implemented | Reception manages visits and requests billing review. The original manager flow refunds simulated payments. P1-09 adds separate provider test refunds. [Dev access](../runbooks/web-delivery.md#support-in-dev) uses a dedicated private host and clinic-scoped staff access. [#191](https://github.com/GeekEast/nestjs-101/pull/191) |
| P0-25 | Platform identity and clinic authorization | Implemented | A-E cover membership policy, [comparison and recovery](../runbooks/authorization.md). F-G shipped [clinic-free sign-in and workplace switching](../decisions/0064-clinic-free-sign-in.md) to Dev in [#229](https://github.com/GeekEast/nestjs-101/pull/229), with [automated Dev checks](../runbooks/dev-portals.md) in [#235](https://github.com/GeekEast/nestjs-101/pull/235). H adds [local SpiceDB enforcement](../decisions/0066-authorization-enforcement.md) for Support and shared facts. Stage I gates [private Dev enforcement](../decisions/0067-dev-authorization.md) on a projection checkpoint. Both stages ship in [#243](https://github.com/GeekEast/nestjs-101/pull/243). |
| P0-26 | Organisation and access management | Implemented | [Team access](../decisions/0068-clinic-staff-access.md) in Support [#249](https://github.com/GeekEast/nestjs-101/pull/249). Preset permissions, operator-verified invitations, suspension, restoration, removal and change history. No real email. [Dev manager checks](../decisions/0069-dev-manager-tests.md) cover both sides of the Support boundary. |

### P1 · Continuity of care

[Continuity and practice](../decisions/0071-continuity.md) use synthetic records only. Track [acceptance](../runbooks/product-acceptance.md#continuity-and-practice) by environment on each PR.

| ID | Capability | Status | Scope and evidence |
|---|---|---|---|
| P1-01 | Follow-up and recall | Implemented | [#257](https://github.com/GeekEast/nestjs-101/pull/257) [Request a return](../decisions/0070-follow-up-recall.md), book or decline, handle callbacks and reopen cancelled returns. [Three-portal acceptance](../runbooks/product-acceptance.md#follow-up-and-recall). |
| P1-02 | Secure messaging | Implemented | Separate clinical and reception threads with read receipts, replies and reopening. [#262](https://github.com/GeekEast/nestjs-101/pull/262) |
| P1-03 | Clinical tasks and inbox | Implemented | Assign dated tasks, track overdue work and record completion. [#262](https://github.com/GeekEast/nestjs-101/pull/262) |
| P1-04 | Documents | Implemented | Exchange and review UTF-8 plain-text reports up to 16 KB. [#262](https://github.com/GeekEast/nestjs-101/pull/262) |
| P1-05 | Investigations | Implemented | Record test requests and results. Release results after review. [#262](https://github.com/GeekEast/nestjs-101/pull/262) |
| P1-06 | Referrals | Implemented | Draft referrals, record simulated handovers and release reviewed replies. [#262](https://github.com/GeekEast/nestjs-101/pull/262) |
| P1-07 | Medication management | Implemented | Request and review renewals against confirmed active medicines. No prescriptions issued. [#262](https://github.com/GeekEast/nestjs-101/pull/262) |
| P1-08 | Practice management | Implemented | Manage team access, service names and future AUD fees as clinic manager. [#262](https://github.com/GeekEast/nestjs-101/pull/262) |
| P1-09 | Financial operations | Implemented | Reserve full test refunds and reconcile provider outcomes. Restricted keys may leave exceptions. [#262](https://github.com/GeekEast/nestjs-101/pull/262) |
| P1-10 | Operational analytics | Implemented | View Sydney visit-month capacity, attendance and net collected fees by clinic. [#262](https://github.com/GeekEast/nestjs-101/pull/262) |

### P2 · Clinical operations

P2.0 delivered the foundations. [P2.1](#p21-delivery) added item ownership and clinical decisions across all three portals. Revisit outbound calling separately under P0-17.

| ID | Capability | Status | Scope and evidence |
|---|---|---|---|
| P2-00 | Engineering and experience foundations | Implemented | [#267](https://github.com/GeekEast/nestjs-101/pull/267) · Protect ongoing work and close the five [acceptance batches](#p20-acceptance) across the independent portals. |
| P2-01 | Unified action centre | Implemented | [#272](https://github.com/GeekEast/nestjs-101/pull/272) Show each role its next action in Inbox. Track conversation reads, notifications and reminders separately. |
| P2-02 | Clinical safety net | Implemented | [#272](https://github.com/GeekEast/nestjs-101/pull/272) Track owners, deadlines, investigation results and referrals through review, patient response and clinician closure. |
| P2-03 | Smart scheduling and waitlist | Implemented | [#325](https://github.com/GeekEast/nestjs-101/pull/325) [Cancellation offers](../decisions/0080-cancellation-offers.md) give one eligible patient a time-limited choice. A confirmed visit keeps existing bookings intact. |
| P2-04 | PDF and image documents | In progress | [Visit files](../runbooks/clinical-files.md) allow the original visit pair to exchange synthetic PDFs, PNGs and JPEGs after checks and clinician review. Private Dev is the acceptance target. |
| P2-05 | Pre-consultation brief | Proposed | Present sourced drafts alongside confirmed facts and require clinician review. |
| P2-06 | Document intelligence | Proposed | Link extracted claims to the reviewed version of each document. |
| P2-07 | Care plans | Proposed | Carry goals, accountable owners and follow-up dates across visits. |
| P2-08 | Clinical handover | In progress | [#272](https://github.com/GeekEast/nestjs-101/pull/272) delivered audited, time-limited cover for one item. Whole-roster planning and permanent reassignment remain outside P2.1. |
| P2-09 | Patient engagement | Proposed | Coordinate reminders and patient actions with preferences and consent. |
| P2-10 | Practice operations | Implemented | [#325](https://github.com/GeekEast/nestjs-101/pull/325) [Practice journey](../runbooks/product-acceptance.md#released-appointments) separates held and open capacity, clinic waitlist outcomes and all-month manager reviews. |
| P2-11 | Clinical assistant | Proposed | Help prepare drafts without autonomous clinical decisions or publication. |
| P2-12 | Audit and governance | In progress | [#272](https://github.com/GeekEast/nestjs-101/pull/272) records handovers, clinician access and decisions. [DOC-001](../../test/clinical-files.test.ts) covers local file decisions, expiry, withdrawal and isolation. Clinical retention and access reviews remain open. |

#### P2.0 acceptance

1. **Inbox recovery**. Keep an unsent reply through conflicts, action changes and list navigation in the verified workspace. Require review before sending again. Restore keyboard focus and clear private edits at identity boundaries.
2. **Responsive and accessible controls**. Keep account and clinic actions reachable at large text sizes. Align visible and accessible button names, search contrast and mobile hit areas across all three portals.
3. **Delivery**. Protect dependent UI from older APIs while retaining independent releases. Measure individual portal builds and promotions, including missing evidence.
4. **Settlement**. Bound checkout and refund work independently. Observe pending work and exceptions. Test slow responses, recovery and the manager-only path with synthetic payments.
5. **Bounded reads and documents**. Page role-scoped work, keep counts consistent and measure large boards. Enforce one UTF-8 byte limit across files, pasted text and the API.

#### P2.1 delivery

The five-session private Preview at `951c586` passed user acceptance before [#272](https://github.com/GeekEast/nestjs-101/pull/272) merged. [ADR 0073](../decisions/0073-clinical-safety-net.md) records the adopted decisions. Use the [acceptance journey](../runbooks/product-acceptance.md#clinical-safety-net) for a repeat run.

- **Release.** Dev promoted the API [#273](https://github.com/GeekEast/nestjs-101/pull/273), Patient [#274](https://github.com/GeekEast/nestjs-101/pull/274), Clinician [#275](https://github.com/GeekEast/nestjs-101/pull/275) and Support [#276](https://github.com/GeekEast/nestjs-101/pull/276). [#277](https://github.com/GeekEast/nestjs-101/pull/277) added an [independent test clinician](../decisions/0074-dev-clinician-cover.md). [#278](https://github.com/GeekEast/nestjs-101/pull/278) promoted the updated API.
- **Dev verification.** Five synthetic identities exercised the handover. The manager offered cover, a second clinician accepted the item, reviewed the result and handled the patient's request for discussion. Closure ended the covering clinician's access. Reception stayed outside clinical routing. This records the engineering check separately from Preview acceptance.
- **Failure cases.** The [integration scenarios](../../test/continuity.test.ts) and [handover model](../../formal/delivery/Handover.tla) cover competing decisions, expiry and lost access. Suspension and reactivation belong in isolated tests. Run the clinical journey separately after the five-identity sign-in check.

#### P2.1 scope

- **A · Ownership** Each open clinical item has one effective clinician or appears in the clinic manager's unowned queue. Count clinician-specific recall exceptions without moving bookings.
- **B · Handover** An active colleague at this clinic accepts time-limited cover for one item. Expiry, withdrawal and suspension end access. A late reply follows its item. A new thread needs its own offer.
- **C · Clinical decisions** Track tests and referrals through review, patient acknowledgement or completed contact and a clinician's final outcome.
- **D · Reminders** Show overdue work immediately, recover unread reminders after downtime and keep reading separate from resolving.
- **E · Action centre** All three portals open role-specific work from Inbox. Keep ordinary reception separate from manager routing. Link to existing follow-ups.
- **F · Accountability** Record transitions and clinician access. Show recent routing events without clinical text.

#### P2.2 scope

See [ADR 0080](../decisions/0080-cancellation-offers.md) and the [acceptance journey](../runbooks/product-acceptance.md#released-appointments). This stage uses portal notices only. Keep external alerts, automatic rescheduling and clinical prioritization out of the lab.

- **A · Preferences** One active [request](../../apps/api/src/waitlist/application.ts) per clinic and patient. Match service, mode, practice, optional clinician and Sydney time window.
- **B · Scheduling** Offer a cancellation or the old time from a move to the oldest eligible request. [Expiry and handoff](../../apps/api/src/waitlist/store.ts) respect a bounded worker outage.
- **C · Patient** [Review](../../apps/web/src/patient/waitlist.tsx) current terms and deadline. Accept, decline or leave. A stale screen cannot book.
- **D · Clinician** [Show holds](../../apps/web/src/clinician/schedule.tsx) without disclosing waiting patient names. Exclude holds from open totals and withdrawal.
- **E · Practice** The [desk](../../apps/web/src/support/waitlist.tsx) can release a request and review seven-day outcomes. [Managers](../../apps/web/src/support/practice.tsx) reach payment exceptions from Today.
- **F · Recovery** Exercise expired and competing claims in the [model](../../formal/scheduling/Waitlist.tla) and [database](../../test/waitlist.test.ts), revoked grants in the refund journey and exact receipt counts on the [large inbox](../labs/inbox-performance.md).

#### P2.3 scope

- **Product** [Visit files](../decisions/0081-clinical-files.md) live in the completed visit Inbox. Patient and treating clinician can submit. The clinician reviews and releases. Reception, managers and covering clinicians have no file access.
- **Engineering** [Exercise the worker](../../test/clinical-files.e2e.ts) with real local scanning and restart. Recheck permissions, deadlines and competing decisions in PostgreSQL. Keep one [loopback scanner](../../infra/chart/templates/files.yaml) with the dedicated file worker in private Dev. Check queue recovery, restricted database grants and HTTP availability during replacement. Keep document drafting separate.
- **Design & UX** [Check both widths](../../apps/web/test/visit-files.spec.mjs) for upload, pending checks, review, sharing, rejection, withdrawal and the absence of staff controls. Skip shared Preview for this change. Verify both directions on private Dev before user acceptance.

### Proposed sequence

Each stage below is a planning decision to revisit with the team. Its product rows above own delivery status. The engineering and design checks below describe what would make the outcome usable.

- **P2.3 · P2-12 and P2-04.** Review the [synthetic file exercise](#p23-scope) on private Dev. Keep real documents out of the lab.
- **P2.4 · P2-05 and P2-06.** Require E05 counterexamples, document versions and consent withdrawal tests before drafting from documents. Let clinicians return to the exact source, edit or reject each claim and distinguish drafts from confirmed facts.
- **P2.5 · P2-07, P2-09 and P2-11.** Validate care plans, engagement and assistance with patients and clinicians. Check ownership and reminder preferences. Show the next action, who can see it and who must confirm it. No autonomous clinical publication.

## Engineering

### Engineering Foundation

EF-01 through EF-08 are **Implemented** for the scopes below. Keep the [audit findings](#engineering-audit-findings) separate. Context counts those findings once. Reviewers maintain the stage status, delivery links and evidence against each exit check.

#### EF-01 · Release Dependency Management

**Implemented · Source CI and promotion checks.** [#286](https://github.com/GeekEast/nestjs-101/pull/286) introduced [TypeScript dependency discovery](../../scripts/platform/portal-requirements.mjs) and a checked [operation inventory](../../infra/web/required-api.json). The first inventory covered 58 Patient, 52 Clinician and 38 Support operations. Shared code can overestimate usage. The [dependency tests](../../scripts/platform/portal-requirements.test.mjs) cover discovery and fallbacks. The [promotion guard](../../scripts/platform/dev-compatibility.mjs) checks both release directions (E02).

**Exit check.** Compare each portal's reachable API calls with its previous release and the target API. Report new requirements, tested fallbacks and unresolved calls. A new Patient-only dependency holds Patient while Clinician and Support remain eligible. Reject a rollback that removes an operation required by a promoted portal.

#### EF-02 · Deployment Orchestration

**Implemented · All three Dev portals.** [#286](https://github.com/GeekEast/nestjs-101/pull/286) rehearsed failed migrations, controller restarts and duplicate completion in kind. [#288](https://github.com/GeekEast/nestjs-101/pull/288) connected Kargo and the private observer to protected promotion PRs. [#293](https://github.com/GeekEast/nestjs-101/pull/293) aligned polling intervals. The [Dev procedure](../runbooks/release-rehearsal.md#e3--operate-hosted-feedback) retains manual recovery and keeps GitHub writes outside the cluster.

[Patient pilot](https://github.com/GeekEast/nestjs-101/pull/289) and concurrent [Patient](https://github.com/GeekEast/nestjs-101/pull/290), [Clinician](https://github.com/GeekEast/nestjs-101/pull/291) and [Support](https://github.com/GeekEast/nestjs-101/pull/292) promotions verified independent pins. In the [later Dev run](https://github.com/GeekEast/nestjs-101/actions/runs/53093445311), Patient needed three observations as peers advanced main. Only [one Patient change](https://github.com/GeekEast/nestjs-101/pull/300) merged.

**Exit check.** Let a portal finish first. Keep its current version serving during migration. Once the pinned API passes [runtime checks](../../scripts/platform/dev-state.mjs), resume the waiting image by digest exactly once. Recheck compatibility before promotion. A failed migration, stale signal or superseded candidate must leave the current portal untouched. Other releases can proceed while it waits.

#### EF-03 · Contract Compatibility

**Implemented · Source and selected releases.** [#294](https://github.com/GeekEast/nestjs-101/pull/294) extended the [Cloud contract workflow](../engineering/api-design.md#cloud-contract-workflow) to the actual reader and provider pins. The [rehearsal](../runbooks/release-rehearsal.md#ef-03--check-old-and-new-consumers) accepted an optional booking input and rejected a new required input and a removed response field. Nine database tests and seven browser cases passed locally. The conservative rollback check blocks changed migration sources. Review external SQL, client retirement and data safety separately.

**Exit check.** Exercise an old reader against the expanded API and a new reader during a rolling upgrade. Demonstrate safe fallback or an explicit hold. Remove an old field or column only after supported readers and rollback targets have moved on.

#### EF-04 · Progressive Delivery

**Implemented · Dev portals.** [#294](https://github.com/GeekEast/nestjs-101/pull/294) introduced [blue-green routing](../decisions/0076-dev-blue-green.md). [#301](https://github.com/GeekEast/nestjs-101/pull/301) aligned diagnostics with the active Service. The API keeps its migration-aware Deployment. Preview keeps disposable Deployments.

- **Local kind.** A broken JavaScript bundle failed analysis while the previous replica served. Restoring its Git pin reconciled the Rollout.
- **Dev.** After [bootstrap](https://github.com/GeekEast/nestjs-101/actions/runs/53092463009), [Clinician](https://github.com/GeekEast/nestjs-101/pull/298), [Support](https://github.com/GeekEast/nestjs-101/pull/299) and [Patient](https://github.com/GeekEast/nestjs-101/pull/300) each passed automatic analysis before traffic moved. Each analysis took 18 seconds in that run. The active endpoints and image digests matched Git. Five synthetic identities passed the [portal checks](../runbooks/dev-portals.md).

**Exit check.** Rehearse a failing rollout with synthetic traffic. Stop expansion, restore a compatible version when safe and require a forward repair for an irreversible migration. Preserve the [Git release history](../runbooks/dev-delivery.md#promote-and-recover).

#### EF-05 · Engineering Observability

**Implemented · Dev.** [Replay one Dev release](../runbooks/release-rehearsal.md#ef-05a--replay-a-release-locally) through Apache DevLake, PostgreSQL and Grafana. [Inspect real GitHub history](../runbooks/release-rehearsal.md#ef-05b--inspect-github-history-locally) for PR cycle time, image inputs, Dev pins and CI outcomes. [Trace portal releases](../runbooks/release-rehearsal.md#ef-05c--trace-a-portal-release) across builds, Kargo admission, pin merges and observed Rollout health. [Collect Dev portal history continuously](../runbooks/release-rehearsal.md#ef-05d--continuous-dev-portal-history) and replay it independently. [Persist verified releases](../runbooks/release-rehearsal.md#ef-05e--shared-release-trace) in a dedicated DevLake database and read them in private Dev Grafana. See [continuous collection](https://github.com/GeekEast/nestjs-101/pull/302) and [shared reporting](https://github.com/GeekEast/nestjs-101/pull/306).

EF-05F–H extend [build timings](../engineering/testing.md#build-timings) (E09) with [API migration and availability](../runbooks/release-rehearsal.md#ef-05f--api-release-evidence), [component metrics](../runbooks/release-rehearsal.md#ef-05g--engineering-metrics) and [retention and recovery](../runbooks/release-rehearsal.md#ef-05h--retention-and-recovery). Measure deployment frequency, lead time, blocked releases and time to the next verified healthy version. Production incident attribution requires an independent incident source.

**Exit check.** Trace [verified releases](../../scripts/platform/release-api.test.mjs) and [a blocked release through recovery](../../scripts/platform/devlake-lab.mjs) in isolation. Separate queue, build, dependency wait and rollout durations. Missing observations remain visible and never count as zero.

#### EF-06 · Build Engineering

**Implemented · EF-06A–C.** [Compare Bazel builds on Windows and Linux](../labs/bazel.md#compare-disk-cache-restores). [#312](https://github.com/GeekEast/nestjs-101/pull/312) restores requested outputs and workspace declarations while deferring intermediate npm files until needed. Check [the output policy](../../scripts/platform/bazel.test.mjs) and measure the first edit as well as a complete cache hit.

**EF-06D–E.** [#316](https://github.com/GeekEast/nestjs-101/pull/316) added [CI build history and regression signals](../engineering/testing.md#bazel-performance-history) after selected [Bazel checks](../../.github/workflows/bazel.yml). Keep PR and main baselines separate. Use [replay tests](../../scripts/platform/build-performance.test.mjs) to verify noise suppression, repeated slowdowns, missing data and recovery. Performance warnings remain advisory while the reference groups fill.

**Exit check.** Compare clean, warm and single-portal builds on the same revision. Verify equivalent outputs, report cache reuse and prove that a shared dependency invalidates every affected target while unrelated targets remain reusable.

#### EF-07 · Performance Engineering

**Implemented · EF-07A–E.** [#318](https://github.com/GeekEast/nestjs-101/pull/318) established the [inbox baseline](../labs/inbox-performance.md). [#319](https://github.com/GeekEast/nestjs-101/pull/319) completed the optimization and regression checks. The [follow-up measurements](../labs/inbox-performance.md#optimization-and-recovery) cover a narrower scoped read, 1/4/8 concurrent readers, two browser widths and a deliberate SQL regression with recovery. [Inbox performance](../../.github/workflows/inbox-performance.yml) publishes a reduced report and [advisory warnings](../../scripts/ci/inbox-report.mjs) on relevant PRs and main pushes. Keep E06 open for the cost of exact counts at larger scales.

**Exit check.** At 1,000 and 10,000 synthetic items, compare query plans, p95 latency, response bytes and rendered rows under the same workload. Demonstrate a regression and its recovery before adopting a CI threshold.

#### EF-08 · Developer Experience

**Implemented.** The [contributor journey](../runbooks/developer.md#contributor-journey) connects local discovery and context checks to [Preview verification](../../scripts/platform/pr-demo.test.mjs) and [promotion diagnosis](../../scripts/platform/contributor.test.mjs). The [read-only commands](../../scripts/platform/contributor.mjs) reuse the CI selectors and release evidence. Recovery remains an operator decision.

**Exit check.** From a clean checkout, run a focused change, verify the Preview revision, diagnose a held promotion and find the recovery procedure without private chat history. Keep credentials and private endpoints out of shared reports.

### Engineering audit findings

The [original audit baseline](https://github.com/GeekEast/nestjs-101/tree/15baa731b652cd123bf9f9d00912593c0d03287b) and the [reviewed revision](https://github.com/GeekEast/nestjs-101/tree/d3dbca12c273207722324d20caedea7c06b11522) apply to both tables. Priority is the original urgency, independent of the product phase. The product ID is the primary related capability. A shipped feature can still have open findings.

| ID | Acceptance criterion | Status | Priority | Product | Evidence and remaining checks |
|---|---|---|---|---|---|
| E01 | Keep responsibility visible after suspension without granting chart access. | Implemented | P1 | P2-08 | [#272](https://github.com/GeekEast/nestjs-101/pull/272) [Cover tests](../../test/continuity.test.ts) exercise a single winner, revocation, expiry and a late reply. [Dev verification](#p21-delivery) uses two clinicians. |
| E02 | Hold only portals that require an unavailable API operation. Reject an incompatible API rollback. | Implemented | P1 | P2-00 | [#267](https://github.com/GeekEast/nestjs-101/pull/267) [Promotion tests](../../scripts/platform/dev-promotion.test.mjs) cover both directions. [#288](https://github.com/GeekEast/nestjs-101/pull/288) automated [private readiness](../runbooks/dev-delivery.md#release-a-portal-that-needs-a-new-api). Manual confirmation remains available for recovery. |
| E03 | Finish slow refund work independently of payment checks and recover a failed attempt. | Implemented | P1 | P2-00 | [#267](https://github.com/GeekEast/nestjs-101/pull/267) [Concurrent claims](../../apps/api/test/sandbox-refund.test.ts) and [workflow recovery](../../apps/api/test/notifications.integration.ts) cover blocked work, failed writes and a continuing checkout clock. |
| E04 | Expose refund backlog and alert recovery. Include a test payment and refund in credential rotation. | Implemented | P1 | P2-00 | [#267](https://github.com/GeekEast/nestjs-101/pull/267) [Alert cases](../../infra/observe/tests/refunds.yaml) and [rotation procedure](../runbooks/operations.md#sandbox-refund-recovery) cover missing samples, exceptions and role checks. No credentials rotated for this review. |
| E05 | Reject unsupported note claims even when the cited turn exists. | Proposed | P1 | P2-05 | [Draft validation](../../apps/api/src/care/note-templates.ts) accepted an allergy claim citing only a microphone check. It rejected missing and out-of-range citations. [Evaluation cases](../engineering/clinical-note-evals.md) are offline. Before P2.4, challenge unrelated turns, negation, corrected doses and speakers. Record input and model revision, require clinician confirmation and clear withdrawn evidence. |
| E06 | Keep authorized inbox work bounded as the clinic history grows. | In progress | P2 | P2-00 | [#267](https://github.com/GeekEast/nestjs-101/pull/267) [Search tests](../../test/continuity.test.ts) cover counts, isolation and cursors. [EF-07](../labs/inbox-performance.md#optimization-and-recovery) reduces receipt lookups and hydrates only the authorized page and focus. [#325](https://github.com/GeekEast/nestjs-101/pull/325) [P2.2](../../apps/api/src/continuity/last-entry-schema.ts) removes per-item entry reads. [Exact counts and compatibility](../decisions/0072-in-progress-work.md) still require scanning visible history and serving legacy readers. |
| E07 | Enforce the same 16,000 UTF-8 byte limit for pasted reports, uploads and API writes. Preserve edits after rejection. | Implemented | P2 | P2-00 | [#267](https://github.com/GeekEast/nestjs-101/pull/267) [Portal checks](../../apps/web/test/continuity.spec.mjs) cover invalid files and multibyte input. [Server tests](../../test/continuity.test.ts) cover the limit and one byte over. The [policy](../../apps/api/src/continuity/policy.ts) recheck with multibyte text and a newline accepted 15,999 and 16,000 bytes and rejected 16,001. |
| E08 | Prove one refund effect across retries and staff permission changes. | Implemented | P2 | P2-10 | [#325](https://github.com/GeekEast/nestjs-101/pull/325) [Synthetic settlement](../../test/continuity.test.ts) revokes both roles after a lost response, rejects both old sessions and reception retries, then verifies one settlement across concurrent manager retries. |
| E09 | Count each portal's build and promotion, including missing stages. | Implemented | P2 | P2-00 | [#267](https://github.com/GeekEast/nestjs-101/pull/267) [Timing fixtures](../../scripts/platform/build-timings.test.mjs) cover matrix names, legacy Web and incomplete samples. Missing evidence cannot count as a zero-duration release. |

## Design & UX

Review each affected role on desktop and mobile. The [screen map](../design-handoff/screens.md#changes-since-the-baseline) distinguishes paired references from journeys awaiting review.

| ID | Acceptance criterion | Status | Priority | Product | Evidence and remaining checks |
|---|---|---|---|---|---|
| D01 | Preserve a reply through conflicts and action changes. Never resend or carry drafts across identities. | Implemented | P1 | P2-00 | [#267](https://github.com/GeekEast/nestjs-101/pull/267) [Inbox tests](../../apps/web/test/continuity.spec.mjs) exercise stale writes, explicit review, uncertain replies and loss of access. |
| D02 | Reach the reply in four Tab presses or fewer and return to the original row. | Implemented | P1 | P2-00 | [#267](https://github.com/GeekEast/nestjs-101/pull/267) [Keyboard flow](../../apps/web/test/continuity.spec.mjs) and the [repeat check](#browser-recheck) verified two presses for Patient and three for staff at both widths. |
| D03 | Keep the clinic, inbox and account reachable at enlarged text sizes. | Implemented | P1 | P2-00 | [#267](https://github.com/GeekEast/nestjs-101/pull/267) [Navigation tests](../../apps/web/test/navigation.spec.mjs) check target bounds, overlap and overflow. The [repeat check](#browser-recheck) also covered 150% root text. |
| D04 | Meet 4.5 to 1 search hint contrast and keep searchable fields clear after typing. | In progress | P1 | P2-00 | [#267](https://github.com/GeekEast/nestjs-101/pull/267) [Search styling](../../apps/web/src/portal-core/inbox.css) reached 6.38 to 1 in all six views. The [field hint](../../apps/web/src/portal-core/inbox.tsx) still disappears with input. Keep the search scope visible. |
| D05 | Include the visible booking, draft and date labels in accessible names. | Implemented | P1 | P2-00 | [#267](https://github.com/GeekEast/nestjs-101/pull/267) Check [earliest selection](../../apps/web/src/patient/appointments.tsx), [draft heading](../../apps/web/src/room/visit-notes.tsx) and [day labels](../../apps/web/src/support/shared.tsx) together. |
| D06 | Make renewal and unread work easy to find without scanning previous messages. | In progress | P2 | P2-01 | [#272](https://github.com/GeekEast/nestjs-101/pull/272) [Role actions](../../apps/web/test/continuity.spec.mjs) separate reminders from conversation reads. [Renewal](../../apps/web/src/portal-core/inbox.tsx) still sits below the list. Offer a direct route from medicines and explain ineligibility. |
| D07 | Jump from a mobile consultation to notes and back to the same utterance. | Proposed | P2 | P0-21 | [Split view](../../apps/web/src/room/clinical-workspace.tsx) still puts the transcript before documents. Preserve edits, device access, patient and audience cues. Remove withdrawn evidence immediately. |
| D08 | Put outstanding refund exceptions within two manager actions across report months. | Implemented | P2 | P2-10 | [#325](https://github.com/GeekEast/nestjs-101/pull/325) [Paired checks](../../apps/web/test/support.spec.mjs) open all months from Today. Verify the count, amount and status above performance and fee editing and exclude reception. |
| D09 | Give narrow inbox, visit and intake controls at least 44 by 44 CSS pixels. | Implemented | P2 | P2-00 | [#267](https://github.com/GeekEast/nestjs-101/pull/267) [Header checks](../../apps/web/test/navigation.spec.mjs), [Support targets](../../apps/web/src/support/support.css) and [clinical tabs](../../apps/web/src/room/clinical-workspace.css) cover the reported controls. Recheck adjacent targets on layout changes. |
| D10 | Maintain a reviewed pair of desktop and mobile references for each changed journey. | In progress | P3 | P2-00 | [Paired browser captures](../../apps/web/test/support.spec.mjs) cover P2.2 at 390 and 1440 px. [Local file checks](../../apps/web/test/visit-files.spec.mjs) add P2.3 at the same widths. [Handoff inventory](../design-handoff/screens.md#changes-since-the-baseline) still lacks reviewed pairs for Support and notifications. Add inbox conflicts, handover, refund exceptions and consent withdrawal with role, state, revision and reviewer. |

### Browser recheck

On the reviewed revision, all 155 local Chromium tests passed with synthetic data. For the additional checks, open the [inbox fixture](../../apps/web/test/continuity.spec.mjs) for Patient, Clinician and reception.

- At 390 and 1440 CSS pixels, try 12 and 500 total messages with up to 25 rendered per page. Open the first row with Enter, count Tab presses to the reply and return to Inbox. Focus returned to that row in all twelve cases. Compare the computed placeholder and input background colours before typing.
- At 320, 360, 390, 768, 801, 1024, 1280 and 1440 pixels, set the root font to 100%, 150% and 200%. Header controls and search stayed within the viewport and passed centre hit tests without page overflow. Browser zoom, physical devices and screen readers still need separate checks.

## Maintenance

Keep a stable ID for each product milestone and each engineering or design finding. Retain closed and deferred findings. Link each finding to its primary product ID, evidence and remaining acceptance work. Update the scope and evidence in the PR that changes the outcome. For Engineering Foundation stages, retain each exit check and distinguish local drills, Dev observations and outstanding limits. Keep unapproved ideas marked Proposed. Follow [context maintenance](../engineering/context.md#product-roadmap-and-decisions) for checks and the [decision log](../decisions/README.md) for architecture.
