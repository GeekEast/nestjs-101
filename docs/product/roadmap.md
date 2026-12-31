# CareFlow product roadmap

CareFlow is an online-first clinic with video and in-person consultations. A patient can book a Phone slot. Calling a mobile number from CareFlow remains deferred.

**Implemented** means the linked change landed for the stated lab scope. Track Preview acceptance, Dev verification and user sign-off separately in the [feature PR](../engineering/conventions.md#product-feature-acceptance). **Deferred** records a paused outcome. **Proposed** items await a product decision. Use **In progress** once work starts.

[Portal navigation](../decisions/0056-portal-navigation.md) keeps the verified workspace in place across Patient, Clinician and Support sections on desktop and mobile. [#199](https://github.com/GeekEast/nestjs-101/pull/199)

## P0 · From booking to payment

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
| P0-24 | Support portal | Implemented | Reception manages visits and requests billing review. Managers resolve reviews and refund simulated payments only. [Dev access](../runbooks/web-delivery.md#support-in-dev) uses a dedicated private host and clinic-scoped staff access. [#191](https://github.com/GeekEast/nestjs-101/pull/191) |
| P0-25 | Platform identity and clinic authorization | Implemented | A-E cover membership policy, [comparison and recovery](../runbooks/authorization.md). F-G shipped [clinic-free sign-in and workplace switching](../decisions/0064-clinic-free-sign-in.md) to Dev in [#229](https://github.com/GeekEast/nestjs-101/pull/229), with [automated Dev checks](../runbooks/dev-portals.md) in [#235](https://github.com/GeekEast/nestjs-101/pull/235). H adds [local SpiceDB enforcement](../decisions/0066-authorization-enforcement.md) for Support and shared facts. Stage I gates [private Dev enforcement](../decisions/0067-dev-authorization.md) on a projection checkpoint. Both stages ship in [#243](https://github.com/GeekEast/nestjs-101/pull/243). |
| P0-26 | Organisation and access management | Implemented | [Team access](../decisions/0068-clinic-staff-access.md) in Support [#249](https://github.com/GeekEast/nestjs-101/pull/249). Preset permissions, operator-verified invitations, suspension, restoration, removal and change history. No real email. [Dev manager checks](../decisions/0069-dev-manager-tests.md) cover both sides of the Support boundary. |

## P1 · Continuity of care

[Continuity and practice](../decisions/0071-continuity.md) use synthetic records only. Track [acceptance](../runbooks/product-acceptance.md#continuity-and-practice) by environment on each PR.

| ID | Capability | Status | Proposed outcome |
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

## P2 · Clinical operations

Build on P2.0 (P2-00). Review the next capabilities in dependency order. Establish a responsible clinician and a traceable decision before combining work queues. Revisit outbound calling separately under P0-17.

| ID | Capability | Status | Outcome |
|---|---|---|---|
| P2-00 | Engineering and experience foundations | Implemented | [#267](https://github.com/GeekEast/nestjs-101/pull/267) · Protect ongoing work and close the five [acceptance batches](#p20-acceptance) across the independent portals. |
| P2-01 | Unified action centre | In progress | Show each role its next actionable work, with separate notification and conversation read states. |
| P2-02 | Clinical safety net | In progress | Track investigations, referrals, owners and deadlines through an explicit clinical disposition. |
| P2-03 | Smart scheduling and waitlist | Proposed | Offer released slots with expiry and a single winner for each opening. |
| P2-04 | PDF and image documents | Proposed | Quarantine, scan and control access before releasing additional document formats. |
| P2-05 | Pre-consultation brief | Proposed | Present sourced drafts alongside confirmed facts and require clinician review. |
| P2-06 | Document intelligence | Proposed | Link extracted claims to the reviewed version of each document. |
| P2-07 | Care plans | Proposed | Carry goals, accountable owners and follow-up dates across visits. |
| P2-08 | Clinical handover | In progress | Preserve immediate suspension and route existing and new work to an authorized clinician with audited, time-limited coverage. |
| P2-09 | Patient engagement | Proposed | Coordinate reminders and patient actions with preferences and consent. |
| P2-10 | Practice operations | Proposed | Bring capacity and financial exceptions to the right clinic staff. |
| P2-11 | Clinical assistant | Proposed | Help prepare drafts without autonomous clinical decisions or publication. |
| P2-12 | Audit and governance | In progress | Trace sensitive access, handovers, retention and document decisions. |

### P2.0 acceptance

1. **Inbox recovery**. Keep an unsent reply through conflicts, action changes and list navigation in the verified workspace. Require review before sending again. Restore keyboard focus and clear private edits at identity boundaries.
2. **Responsive and accessible controls**. Keep account and clinic actions reachable at large text sizes. Align visible and accessible button names, search contrast and mobile hit areas across all three portals.
3. **Delivery**. Protect dependent UI from older APIs while retaining independent releases. Measure individual portal builds and promotions, including missing evidence.
4. **Settlement**. Bound checkout and refund work independently. Observe pending work and exceptions. Test slow responses, recovery and the manager-only path with synthetic payments.
5. **Bounded reads and documents**. Page role-scoped work, keep counts consistent and measure large boards. Enforce one UTF-8 byte limit across files, pasted text and the API.

### P2.1 · Clinical safety net and action centre

[ADR 0073](../decisions/0073-clinical-safety-net.md) defines the item boundary. Follow the [acceptance journey](../runbooks/product-acceptance.md#clinical-safety-net) before marking the slice implemented.

- **A · Ownership** Each open clinical item has one effective clinician or appears in the clinic manager's unowned queue. Count clinician-specific recall exceptions without moving bookings.
- **B · Handover** An active colleague at this clinic accepts time-limited cover for one item. Expiry, withdrawal and suspension end access. A late reply follows its item. A new thread needs its own offer.
- **C · Clinical decisions** Track tests and referrals through review, patient acknowledgement or completed contact and a clinician's final outcome.
- **D · Reminders** Show overdue work immediately, recover unread reminders after downtime and keep reading separate from resolving.
- **E · Action centre** All three portals open role-specific work from Inbox. Keep ordinary reception separate from manager routing. Link to existing follow-ups.
- **F · Accountability** Record transitions and clinician access. Show recent routing events without clinical text.

P2-08 still reserves broader workforce planning. P2-12 still covers retention, access review and document governance. No automatic reassignment of future appointments or clinician-specific recalls.

### Suggested sequence after acceptance

- P2.1 brings the minimum of P2-08 and P2-12 into P2-02 before P2-01 aggregates the work.
- P2.2 combines P2-03 and P2-10 around reliable notifications and financial reporting.
- P2.3 extends P2-12 before opening P2-04 to additional formats.
- P2.4 requires offline evidence checks and revocation tests before P2-05 and P2-06.
- P2.5 evaluates P2-07, P2-09 and P2-11 with clinicians and patients.

## Maintenance

Keep an item's ID when its priority changes. Update the scope and evidence in the PR that changes the outcome. Keep unapproved ideas marked Proposed. Follow [context maintenance](../engineering/context.md#product-roadmap-and-decisions) for checks and the [decision log](../decisions/README.md) for architecture.
