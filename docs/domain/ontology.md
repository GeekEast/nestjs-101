# Domain ontology

The diagram describes current business relationships. Labels distinguish roles, records and lifecycle phases. See [the glossary](glossary.md) for storage aliases.

```mermaid
erDiagram
  MEMBER ||--o{ WAITLIST_REQUEST : requests
  SERVICE_OPTION ||--o{ WAITLIST_REQUEST : specifies
  SLOT |o--o{ WAITLIST_REQUEST : offered
  APPOINTMENT ||--o{ CLINICAL_FILE : anchors
  MEMBER ||--o{ CLINICAL_FILE : submits
  APPOINTMENT ||--o{ CARE_ITEM : anchors
  CARE_ITEM ||--|{ CARE_ENTRY : retains
  MEMBER ||--o{ CARE_ENTRY : writes
  CARE_ITEM ||--o{ CARE_SEEN : marks
  MEMBER |o--o{ CARE_ITEM : covers
  CARE_ITEM ||--o{ CARE_ALERT : raises
  CARE_ALERT ||--o{ CARE_ALERT_SEEN : tracks
  MEMBER ||--o{ CARE_ALERT_SEEN : reads
  HEALTHCARE_SERVICE ||--o{ SERVICE_EDIT : records
  INVOICE ||--o| REFUND_ORDER : reserves
  PATIENT_ACCOUNT ||--o{ ACCOUNT_SESSION : precedes_membership
  HOSTED_IDENTITY o|--o{ MEMBER : explicitly_binds
  ORGANIZATION ||--o{ MEMBER : registers
  MEMBER ||--o{ MEDICAL_RECORD : anchors_patient_account
  MEMBER ||--o| MEDICAL_RECORD : owns_at_clinic
  MEDICAL_RECORD ||--o{ RECORD_REVISION : retains
  APPOINTMENT ||--o{ RECORD_REVISION : authorizes
  ORGANIZATION ||--o{ LOCATION : operates
  ORGANIZATION ||--o{ HEALTHCARE_SERVICE : offers
  HEALTHCARE_SERVICE ||--o{ SERVICE_OPTION : supports
  LOCATION o|--o{ SERVICE_OPTION : hosts_in_person
  MEMBER ||--o{ SLOT : publishes_as_practitioner
  MEMBER ||--o{ NOTE_TEMPLATE : owns_as_practitioner
  MEMBER ||--o{ APPOINTMENT : books_as_patient
  SLOT ||--o{ APPOINTMENT : referenced_by
  APPOINTMENT ||--o| VIDEO_SESSION : supports
  APPOINTMENT ||--o| SCRIBE_DEMO_CHOICE : records
  APPOINTMENT ||--o| ARRIVAL : tracks
  APPOINTMENT ||--|| CHART : owns
  APPOINTMENT ||--|{ FACT : produces
  FACT ||--|| OUTBOX_ENTRY : queues
  FACT ||--o| ACTIVITY : projects
  FACT ||--o| NOTIFICATION_INTENT : schedules
  FACT ||--o{ NOTIFICATION : explains
  MEMBER ||--o{ NOTIFICATION : reads
  MEMBER ||--o| NOTIFICATION_PREFERENCES : chooses
  APPOINTMENT ||--o| FOLLOW_UP : requests
  FOLLOW_UP ||--|{ FOLLOW_UP_EVENT : records
  FOLLOW_UP o|--o| APPOINTMENT : links_return
  APPOINTMENT ||--o| INVOICE : incurs
  INVOICE ||--o| CHECKOUT_ATTEMPT : reserves
  MEMBER ||--o| WAITING_ENTRY : joins_as_patient
```

## Interpret the relationships

- A hosted identity is the verified issuer and subject. [First sign-in](../decisions/0064-clinic-free-sign-in.md) can create a profile without clinic access. A confirmed service choice creates a patient membership. Provider email and profile claims never link accounts or grant a role.
- One patient account can anchor a membership at each participating clinic. Each clinic owns its record. An authenticated patient can join a second clinic explicitly, with sharing initially off. Matching names and handles never link records.
- A clinician can record an allergy, condition or medication during an assigned consultation. Each correction adds a revision. Recent visits come from published summaries. Sharing reads a live subset of confirmed active entries without copying the history. See [ADR 0048](../decisions/0048-medical-records.md).

- In protected care labs, the clinic key identifies an organization. Locations never partition member identities. A service may support remote care and several physical sites. A remote option has no location. See [ADR 0034](../decisions/0034-hybrid-catalogue.md) for the service-first booking plan. [Hybrid availability](../decisions/0035-hybrid-booking.md) offers several options on one slot. The appointment retains the selected terms. Visits predating these terms remain unspecified.
- A slot may be referenced by many cancelled appointments and at most one non-cancelled appointment. A move changes the snapshot's slot. Earlier slots remain in the ordered facts. Every active visit requires a published slot. The clinician can withdraw an unoccupied future time and republish it with the same ID.
- Only active staff memberships grant access. Invited, suspended and removed memberships grant none. Changing the role or state advances a membership revision and invalidates earlier sessions.
- A [platform account](../decisions/0062-platform-authorization.md) can have different member IDs and roles across organizations. Each clinical session uses one membership. A clinic-free account session has no clinical permissions. A local record link grants no hosted sign-in or staff authority.
- An active video visit can open one short-lived media room. Completion closes media access. Media events never advance the appointment version.
- An in-person arrival uses the booked practice. A separate patient grant can permit one clinician-controlled room microphone. A shared microphone identifies a source, never a clinical role.
- An AI notes request belongs to the visit. A patient can decline or grant once and can withdraw a grant. Reconnecting to video preserves the choice. No choice carries over to another visit.
- A personal template revision belongs to one clinician within a clinic. The clinician can set a system or owned template as the default at that clinic. Fixed text is separate from optional AI fields. Replacing or deleting the format leaves saved chart text unchanged.
- An arrival tracks attendance on an existing appointment. A call reserves one clinician until release, withdrawal, a move, cancellation or completion. Neither check-in nor call changes the booking version. The assigned clinician starts the called visit.
- Intake belongs to one appointment and survives a move. A patient draft stays private. Submission replaces shared answers without changing the patient profile. Starting the consultation freezes the submitted answers. No submission means no intake in visit history.
- The environment selects one payment provider for pending invoices. A change of provider preserves the original method for settled invoices. Only the current Stripe attempt is retained on an invoice. An expired unpaid session releases it. A paid session stays bound to the invoice. Browser navigation has no authority over settlement.
- The chart exists on booking. The consultation begins on `started`. Clinical edits require an assigned actor and an in-progress visit. Completing it freezes edits, publishes any summary and creates the invoice. Payment does not reopen care. Chart revisions track reviewed text separately from appointment fact versions.
- A prescription request belongs to the chart. During the consultation the patient can move it from `none` to `pending` once. Only the assigned practitioner can resolve it as `approved` or `declined`. A pending request blocks completion. The decision is immediately visible to both participants and independent of the text revision.
- Each fact has a publication intent, including during earlier labs with no relay. An activity may be absent while delivery lags. A waiting ticket references a member by clinic and patient. A successful match deletes that ticket and reuses its UUID in one transaction.
- A patient's profile and an appointment chart have different lifetimes and access rules. The current profile policy allows the assigned practitioner to read after completion. Review retention and revocation before changing this policy.

## Possible extensions

A consultation needs an independent ID if one appointment can produce multiple encounters. A real prescription needs its own authorization and audit lifecycle. Partial payments require a ledger. These are design questions for future labs, absent from the current schema.

The [event catalogue](event-catalog.md) is the executable lifecycle reference. The [invariants](business-rules.md) capture restrictions that cardinality alone cannot express.

## Clinic operations

[Support](../decisions/0054-support-portal.md) acts on an existing clinic membership and appointment. A billing review belongs to one invoice. The staff actor and a controlled reason are kept in audit. A check-in belongs to the visit and grants no authority to make a consent decision.
