# Keep note formats private to the clinician and resolve revisions on the server

Status · Accepted

## Context

[Provider notes](0043-template-notes.md) use a fixed schema. Clinicians need different headings and section orders across visits. A personal preference must never grant access to a chart or change the meaning of an existing note.

## Decision

Keep SOAP first and read-only. Clinicians can copy SOAP or paste a free-text document. Scope names and definitions to the clinician and clinic. Reserve the name SOAP. Store the editable source as text. A template can contain headings, lists, bold text and optional single-line instructions in square brackets. The editor renders this subset as text nodes, never active HTML. The chart remains plain text. Match its 2,000 character limit, allow at most 16 instructions with 300 characters each and reject empty, nested or unbalanced brackets.

Store one current definition per template. A successful edit replaces its public UUID and increments the revision. Updates and deletes match the current UUID, clinic and owner in one statement. An obsolete write cannot overwrite a concurrent edit. Audit the stable internal ID in the same transaction. There is no booking event or patient data in the definition.

For generation, resolve the selected revision before the provider call and check it again before returning a result. Parse the source on the server. Generate numbered schema keys and place only bracket contents alongside the transcript as untrusted input. Keep the policy, source checks and system SOAP instructions server-owned. Neither the title nor fixed prose goes to the model. Replace each field once, in order, with a reviewed draft candidate or "Not documented" when evidence is missing. Keep evidence for each field separate from clinician-authored fixed text. Source numbers establish traceability but cannot prove factual accuracy. Check both generated and fixed text before saving.

Preserve consent and withdrawal for video and [in-person care](0044-in-person-notes.md). The private Preview uses local speech excerpts and blanks. Manual insertion uses blanks without speech or consent. A template without instructions needs no generation request. The API refuses such requests before reserving a provider attempt.

## Consequences

Install the additive table and API grants before deploying the API, then release the editor. Older clients still use SOAP. Roll back Web and API first and retain the table. Dropping it loses personal formats. No backfill is needed.

Editing or deleting a format never rewrites chart text. There is no revision browser or clinic-wide sharing. If a stale selection fails, refresh the list and choose the current version. Manual care stays available.

## Revisit

Revisit ownership and retention before sharing formats across clinicians or storing historical definition versions.
