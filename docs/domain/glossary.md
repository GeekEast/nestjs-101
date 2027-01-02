# CareFlow glossary

Use these terms in discussions, DTOs and reviews. [The ontology](ontology.md) records relationships. [The rule catalogue](business-rules.md) records enforced behavior.

| Term | Meaning in this lab | Code or storage |
|---|---|---|
| Waitlist request | A patient's clinic, service option, optional clinician and preferred Sydney dates and hours for one cancellation offer. Joining leaves existing visits untouched. | `cancellation_list` |
| Waitlist hold | A released slot reserved across every mode for one patient's decision. The deadline ends the right to confirm. A short handoff window protects the next candidate while the worker runs. | `cancellation_hold`, [ADR 0080](../decisions/0080-cancellation-offers.md) |
| Clinical cover | A temporary responsibility for one item accepted by another active clinician in its source clinic. | `care_responsibility` |
| Action centre | The current role's open work. Reading a reminder leaves the conversation and patient receipt unchanged. | `care_signal`, `care_alerts`, `care_alert_seen` |
| Visit file | A synthetic document tied to the original pair on a completed appointment. The clinician reviews a checked upload before sharing it. | `clinical_files`, [ADR 0081](../decisions/0081-clinical-files.md) |
| Care item | A clinic conversation, assigned task, text report, investigation, referral or medicine renewal linked to a completed visit. | `care_items`, `care_entries`, `care_seen` |
| Refund order | A manager-approved request to reconcile one full provider refund on a reviewed paid test invoice. | `refund_orders` |
| Hosted enrollment | A verified new identity confirms a display name before choosing a service. A pending setup cannot access patient data. | `oidc_signup`, `oidc_members` |
| Platform account | Internal projection of a verified identity and explicit memberships. Each membership has one role at one organization. | `PlatformAccount`, `oidc_members` |
| Patient account | Before a first clinic selection, a patient profile has no clinical role. The first member then anchors the credential. Joining another clinic creates a separate local member explicitly. | `patient_accounts`, `account_sessions`, `medical_records.account_id` |
| Medical record | Longitudinal history for one patient membership at one clinic, including completed summaries and versioned clinical entries. | `medical_records`, `medical_record_revisions` |
| Allergy review | Unknown until a clinician records a positive entry or explicitly confirms no known allergies. Retiring the last active allergy returns to unknown. | `allergy_status` |
| Record sharing | Revocable, directional permission to read active confirmed entries during treatment at the other clinic. Independent of audio and AI consent. | `sharing`, `sharing_revision` |
| Organization | Healthcare tenant. The existing clinic key identifies it. One organization can operate several physical sites and offer remote care. | `organizations.clinic` |
| Location | One physical site with an address and local time zone. Its ID is scoped to an organization. | `locations` |
| Healthcare service | What the patient seeks. General consultation is the initial half-hour service. | `healthcare_services` |
| Practice discovery | Compare active sites for one service inside the signed-in organization. Straight-line distances use a temporary search origin in the browser. | `GET /practices` |
| Consultation mode | How care is delivered, independent of booking and payment channels. | `video`, `phone`, `in_person` |
| Service option | A supported mode for one service, with a location only for in-person care. A booking still needs a slot. | `service_options` |
| Clinic | Existing tenant key and boundary of appointment ownership. North and South are protected. The anonymous sandbox has no catalogue. | `Clinic` and `members.clinic` |
| Member | One organization membership in one clinic. A handle is unique within that clinic. | `Member` |
| Actor | Request identity with member ID, clinic, role and grants. The sandbox supplies a synthetic administrator. | `Actor` |
| Patient | Member receiving care. Their intake profile spans their appointments in this clinic. | `role = patient`, `profile` |
| Portal | A browser workspace scoped to a role or role group. [Support](../decisions/0054-support-portal.md) groups reception and manager sessions for clinic operations. | [Portal boundaries](../decisions/0023-portal-sessions.md) |
| Practitioner | Member who publishes availability and conducts assigned consultations. | `role = practitioner`. Existing wire and column name `doctorId` identifies this member. |
| Slot | One practitioner start on a UTC half-hour boundary. Withdrawal hides a future opening but preserves its ID and cancelled history. | `Slot`, SQL `slots.published` |
| Booking terms | Server snapshot of the agreed service, mode, physical site when required, duration and AUD fee. Only hybrid bookings have terms. | `appointments.terms`, v2 booking fact |
| Appointment | Durable agreement between patient and practitioner at a slot. Its ID survives rescheduling. | `Appointment`, SQL entity `Visit` |
| Visit | Storage name for the current appointment snapshot. Prefer appointment in new domain language. | `appointments` table |
| Consultation | The clinical phase between starting and completing the appointment. It shares the appointment ID. | `in_progress` and `completed` |
| Chart | Appointment-scoped internal notes, summary draft, simulated prescription decision and document markers. | `ChartRow` |
| Visit intake | Optional answers for one appointment. The patient can keep a private draft alongside the version shared with their clinician. | `charts.intake` |
| Follow-up plan | A clinician's structured request for one return after a consultation, with a recommended date range and eligible appointment options. | `follow_ups.source` |
| Recall queue | Open plans needing booking help, clinical review or contact after the suggested dates. Future callbacks remain visible separately. | [Follow-ups](../decisions/0070-follow-up-recall.md) |
| Consultation summary | Patient-facing text and optional follow-up published at completion. The revision identifies the clinician's saved draft. | `chart.summary`, `chart.followUp`, `chart.revision` |
| Prescription request | One optional simulated review during an active visit. The assigned clinician's decision is final and issues no prescription. | `chart.prescription` |
| Invoice | Amount owed for a completed appointment, in integer AUD cents for this lab. | `invoices.appointment_id` |
| Checkout attempt | A server-issued reservation shared by Stripe Sandbox retries until verified expiry or settlement. It excludes simulated payment while active. | `invoices.stripe_attempt` |
| Payment or refund | A conditional change to one invoice's status. Refunds apply only to simulated payments. No payment ledger or insurer claim is submitted. | `pending → paid → refunded` |
| Video session | A two-person media room attached to an active video appointment. Leaving is reversible. Ending the room does not complete the visit. | `appointments.video_id` |
| Room microphone | A single clinician-controlled audio publisher for in-person note taking. The room has a listener but no patient media participant. | `room-local-v1`, `room-oak-astra-v1` |
| AI notes demo consent | A patient choice about a simulated transcription and drafting request for one active video visit. It grants no media access. | `appointments.scribe_demo_v1` |
| Local speech consent | A separate, single-video decision to let an automated listener transcribe the two microphones on the private server. | `appointments.scribe_local_v1` |
| Provider consent | A separate choice for this video to send microphone audio to Speechmatics AU and allow clinician-requested drafting from final speech with OpenAI. | `appointments.scribe_provider_v1` |
| Voice label | A diarization estimate scoped to one microphone publication. A label cannot prove identity or clinical role. | `video/oak.ts` |
| Note template         | Reusable text with optional fields, writing preferences and missing evidence rules. SOAP is the read-only fallback for clinician defaults. A personal format belongs to a clinician at one clinic. Edits replace the selectable revision. | [Personal templates](../decisions/0045-personal-note-templates.md)                      |
| Reviewed extract | Utterances the clinician checks and explicitly adds to unsaved internal notes. No automatic chart or patient summary write. | Clinician browser |
| Arrival | One check-in for an already scheduled visit. A new arrival gets a fresh ID even if the appointment stays the same. | `appointments.arrival_id`, `arrived_at`, `called_at` |
| Ticket | Server-issued waiting-room identity reused as appointment ID on successful matching. | `waiting_tickets.id` |
| Fact | One accepted appointment lifecycle event in a versioned stream. | `Fact`, SQL `facts` |
| Notification | Patient-owned update or time-limited reminder with read state and a simulated email receipt. | SQL `notifications` checked against the current appointment version |
| Notification intent | Independent, leased request for Temporal to process an appointment fact. | SQL `notification_outbox` |
| Activity | A patient's projected event with a simulated notification. It may arrive later than the SQL commit. | SQL `activity_inbox` joined to `facts` |
| Staff invitation | A pending clinic membership with a proposed role. It has no login until an operator binds a verified identity. | [Staff access](../decisions/0068-clinic-staff-access.md) |
| Audit entry | Actor, action, target and time for selected reads and changes. The source of appointment replay is the fact stream. | SQL `audit` |

A role describes the responsibilities of one membership. A claim can enable a class of actions within its grants. A named permission targets a specific operation. Assignment and ownership determine which record that actor may act on.
