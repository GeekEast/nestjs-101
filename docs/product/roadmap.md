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

These candidates have no committed delivery dates. **P1-01 is the recommended next discussion.** Today a clinician can suggest a return in two weeks and the patient can [book again](../runbooks/product-acceptance.md#visit-history-and-consultation-summary). The [reminder timers](../../apps/api/src/notifications/timing.ts) require a booking. A patient who never rebooks receives no recall.

| ID | Capability | Status | Proposed outcome |
|---|---|---|---|
| P1-01 | Follow-up and recall | Proposed | Set a return window, remind an unbooked patient and surface overdue follow-ups to reception. Reopen a recall if the linked booking is cancelled. |
| P1-02 | Secure messaging | Proposed | Let patients and their care team exchange messages after a visit. |
| P1-03 | Clinical tasks and inbox | Proposed | Assign work, track due dates and follow up on unresolved tasks. |
| P1-04 | Documents | Proposed | Share patient uploads and reports with authorised clinicians. |
| P1-05 | Investigations | Proposed | Track test requests, returned results and clinician review. |
| P1-06 | Referrals | Proposed | Prepare referrals and track replies from other providers. |
| P1-07 | Medication management | Proposed | Review long-term medicines and renewal requests across visits. |
| P1-08 | Practice management | Proposed | Manage staff, services and pricing within a clinic. |
| P1-09 | Financial operations | Proposed | Manage provider refunds, reconciliation and exceptions. |
| P1-10 | Operational analytics | Proposed | See attendance, capacity use and revenue by clinic. |

## Maintenance

Keep an item's ID when its priority changes. Update the scope and evidence in the PR that changes the outcome. Keep unapproved ideas marked Proposed. Follow [context maintenance](../engineering/context.md#product-roadmap-and-decisions) for checks and the [decision log](../decisions/README.md) for architecture.
