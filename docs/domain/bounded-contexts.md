# Ownership and bounded contexts

These are responsibility boundaries within a modular monolith. The [workspace graph](../generated/workspaces.md) describes code dependencies. The [architecture guide](../architecture.md) shows transactions and deployments.

| Context | Authoritative writes | Collaborates through | Does not decide |
|---|---|---|---|
| [Scheduling waitlist](../decisions/0080-cancellation-offers.md) | Preference, offer, deadline and patient decision | Scheduling transaction, portal notice, Support queue and Temporal sweep | Clinical urgency, priority overrides, message delivery or automatic rescheduling |
| [Continuity](../decisions/0071-continuity.md) | Messages, assigned work, plain-text reports, [local visit files](../decisions/0081-clinical-files.md), investigations, referral replies, renewal reviews, [item cover and clinical closure](../decisions/0073-clinical-safety-net.md) | Completed visits and current medicine versions | Medical record changes, external delivery or prescriptions |
| [Practice](../decisions/0071-continuity.md) | Service edits and approved Sandbox refund orders | Catalogue, Support, billing and Temporal reconciliation | Historical prices and live payments |
| [Follow-ups](../decisions/0070-follow-up-recall.md) | A clinic return window, linked visit, contact history and patient decision | Completion, scheduling, patient inbox and reception queue | Appointment validity, clinical advice or an external communication channel |
| [Support](../decisions/0054-support-portal.md) | Clinic billing review requests and resolution | Scheduling commands, waiting room arrival, simulated billing, delivery receipts and staff audit | Clinical decisions, consent, cross-clinic records or provider settlement |
| [Identity and directory](../decisions/0062-platform-authorization.md) | Clinic membership, account credentials, issuer bindings, roles and intake profile | [Service selection and workplace switches](../decisions/0064-clinic-free-sign-in.md), single-clinic actor, named permissions and scoped profile lookup | Appointment capacity or payment |
| [Longitudinal care](../decisions/0048-medical-records.md) | Patient-authorized links, sharing preferences, clinician-attested changes and allergy reviews | Membership, locked assigned visit, published summaries and transactional audit | Chart edits, prescribing, AI consent or cross-clinic account matching |
| [Practice discovery](../decisions/0036-practice-discovery.md) | Scheduling query over active service options, openings and the current patient’s completed visits | Next opening and most recent visit per site | Capacity reservation, cross-clinic identity, or patient coordinates |
| [Service catalogue](../decisions/0034-hybrid-catalogue.md) | Organization metadata, physical locations, services and supported options, provisioned by migration | Read-only catalogue in the verified clinic | Practitioner availability, appointment capacity or fee settlement |
| Scheduling | Slot publication and withdrawal, assigned practitioner, offered options, agreed terms, appointment snapshot and fact versions | Clinician week, appointment commands, history and versioned facts | Permission to read notes or whether an invoice is paid |
| Clinical care | Visit intake, scheduled arrivals, video admission and closure, consent, transient speech, personal note formats and reviewed notes, calls, chart contents, patient summaries, mock decisions and document markers | Appointment lock, scoped visit history and completion preconditions | Patient identity, fee settlement or queue order |
| Billing | Invoice at completion using the agreed fee or legacy clinic policy, payment and refund transitions | Completion transaction, patient self-service, verified Stripe test sessions and finance claim for staff simulations | Whether a request is clinically approved |
| Walk-in waiting room | Pending queue entries and the head ticket for a clinic | Join, select by sequence and consume in SQL | Final appointment uniqueness, which belongs to SQL |
| Notifications | Appointment updates, reminders, patient read state, delivery preferences and simulated email | Locked scheduling version, Temporal signals and patient scope | Scheduling or real contact details |
| Activity | Inbox and patient timeline | Appointment facts, local projection or SQS ID | Whether a booking committed |
| Audit | Append-only application evidence of selected successful operations | Local writes with actor and target | Current appointment status |

## Deliberate seams

**Booking** creates a chart shell before clinical work begins. **Completion** is a scheduling transition subject to care rules and creates a billing obligation atomically. Those operations justify sharing the PostgreSQL transaction for now. See [ADR 0009](../decisions/0009-cloud-monolith.md).

**Matching** runs inside scheduling. Two callers may read the same head. The booking transaction deletes that exact ticket by clinic, patient and ID. A failed booking rolls the deletion back. **Projection** is asynchronous and can be rebuilt from facts. Never authorize a chart read or promise a free slot using projected activity.

A new shared package needs two actual consumers with identical semantics and an explicit owner. The current shared vocabulary is [contracts](../../packages/contracts/src/index.ts). Keep entities, auth policies and ORM models local unless a new decision establishes a stronger shared contract.
