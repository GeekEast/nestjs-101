# Link patient memberships and scope the longitudinal record to a clinic

Status · Accepted

[PR #163](https://github.com/GeekEast/nestjs-101/pull/163) implemented the clinic record, membership links and revocable sharing. The [record tests](../../test/record.test.ts) cover the access boundary.

## Context

A returning patient can see a different clinician. The [original chart](0024-visit-summary.md) and [clinic membership](0002-multi-tenancy.md) must stay private. The same handle can belong to unrelated patients at different clinics. A physical practice location is not a tenant.

## Decision

One patient account originates with one patient member. The original member ID anchors the platform identity. Only the authenticated patient can enrol in the other clinic. Create a new local member and an empty record there, retaining the original login credential in one place. Fail on a handle collision. Never deduplicate existing records by name, handle or demographics. Every login and session still selects a single clinic. Other roles cannot enrol on a patient's behalf.

The patient can read their own local medical record. A practitioner must present an appointment ID, pass the normal tenant and assignment checks and hold the visit lock while it is in progress. The patient's record provides only completed summaries and follow-up, never other clinicians' internal notes. Historical chart access stays unchanged. Do not import old intake, profile text, prescription decisions or generated suggestions as verified facts.

Patients can explicitly share active, confirmed allergies, problems and medicines from one enrolled clinic with the other. This live, one-way permission includes future confirmations until revoked. Only a treating clinician at the destination sees the read-only subset. No visit text, identifiers, revision trail or negative allergy assertions cross the boundary. Recheck the grant on each read and serialize with revocation. Revocation prevents later reads but cannot recall information already seen. Do not feed records into the scribe, AI provider, outbox, activity feed or application logs. Audit reads and revisions by opaque ID.

## Consequences

A new TypeORM migration backfills one independent membership per existing patient. First access covers registration during rollout. Apply it with the usual API grants before rolling out the API. Deploy the compatible Web independently. Older replicas do not recognise a secondary login until the API rolls forward. Leave tables and links intact on rollback and disable the new UI first. Never run the destructive down migration over used records.

Clinical changes append a version per entry under a clinic record lock. An expected version prevents stale corrections. Appointment completion does not publish or roll back record edits. Saving one deliberately takes effect immediately. The timeline queries the same database to avoid eventually consistent authorization. PostgreSQL transactions, HTTP race tests and the existing chart policy cover this boundary. No new asynchronous protocol or change to chart disclosure is required.

## Revisit

Review proof of identity, emergency access, sensitive conditions, retention, credential recovery and local policy before supporting real care. Introduce a clinic-pair grant table before adding a third tenant. Add coded terminology and interoperability only with a concrete consumer.
