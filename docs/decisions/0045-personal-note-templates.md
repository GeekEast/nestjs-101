# Keep note formats private to the clinician and resolve revisions on the server

Status · Accepted

## Context

[Provider notes](0043-template-notes.md) use a fixed schema. Clinicians need different headings and section orders across visits. A personal preference must never grant access to a chart or change the meaning of an existing note.

## Decision

Keep SOAP first and read-only. A clinician with a consultation claim can copy it or start a format with one section. Scope personal names and definitions to the clinician and clinic. Support up to eight distinct content types. Reject blank and duplicate headings, duplicate types and the reserved name SOAP.

Store one current definition per template. A successful edit replaces its public UUID and increments the revision. Updates and deletes match the current UUID, clinic and owner in one statement. An obsolete write cannot overwrite a concurrent edit. Audit the stable internal ID in the same transaction. There is no booking event or patient data in the definition.

For generation, resolve the selected revision before the provider call and check it again before returning a result. Only server-owned keys and instructions reach the provider. The title and headings are presentation text. Preserve the existing consent, evidence, withdrawal and explicit save rules for video and [in-person care](0044-in-person-notes.md). Local speech supplies excerpts for a worksheet. Clinicians may insert blank headings without speech or consent.

## Consequences

Install the additive table and API grants before deploying the API, then release the editor. Older clients still use SOAP. Roll back Web and API first and retain the table. Dropping it loses personal formats. No backfill is needed.

Editing or deleting a format never rewrites chart text. There is no revision browser or clinic-wide sharing. If a stale selection fails, refresh the list and choose the current version. Manual care stays available.

## Revisit

Revisit ownership and retention before sharing formats across clinicians or storing historical definition versions.
