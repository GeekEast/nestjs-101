# Keep note formats private to the clinician and resolve revisions on the server

Status · Accepted

## Context

[Provider notes](0043-template-notes.md) use a fixed schema. Clinicians need different headings and section orders across visits. A personal preference must never grant access to a chart or change the meaning of an existing note.

## Decision

Keep SOAP as the read-only fallback. Offer general, follow-up, mental health and psychology formats for direct use or copying. A personal copy belongs to one clinician at one clinic. Reserve the name SOAP. Store the editable source as free text. The editor renders headings, lists, bold text and fields as text nodes, never active HTML. The chart remains plain text.

Allow 20,000 characters in a template or internal note. Keep the patient summary at 2,000. A field uses `[what to extract] (How: style) (Blank)`. The two suffixes are optional. Naming the style suffix preserves ordinary parentheses in prose. Limit each of up to 64 single-line fields, each style and the overall instructions to 1,000 characters. Reject empty or nested field requests. The server applies the missing evidence policy after validation. Default to "Not documented", insert a blank or omit unsupported lines and empty headings. A field can override the default. Never drop a supported value from a mixed line.

Store one default per clinician and clinic. A clinician can choose any built-in or owned template. Lock the current personal revision before writing the preference and reference the stable template ID through an ownership-scoped foreign key. An edit keeps the preference and deletion clears it in the same transaction. A missing preference or retired system format resolves to SOAP. The preference contains no visit or patient data.

Read the default when opening the current arrival. Use one in-memory selection for manual insertion and drafting before and after consent. Polls never overwrite it. A clinician must reselect an unavailable revision. Reopening the page starts from the saved default. This keeps temporary choices out of persistent chart data.

Store one current definition per template. A successful edit replaces its public UUID and increments the revision. Updates and deletes match the current UUID, clinic and owner in one statement. An obsolete write cannot overwrite a concurrent edit. Audit the stable internal ID in the same transaction. There is no booking event or patient data in the definition.

For generation, resolve the selected revision before the provider call and check it again before returning a result. Parse the source on the server. Generate numbered schema keys and send field requests and writing preferences alongside the transcript as untrusted input. Cap variable input at 96,000 UTF-8 bytes and output at 8,000 tokens for editable layouts or 2,400 for SOAP. Keep the policy, source checks and system SOAP instructions server-owned. Neither the title nor fixed prose goes to the model. Replace each field once, in order, with a reviewed draft candidate or its missing evidence fallback. Keep evidence for each field separate from clinician-authored fixed text. Source numbers establish traceability but cannot prove factual accuracy. Check both generated and fixed text before saving.

Preserve consent and withdrawal for video and [in-person care](0044-in-person-notes.md). The private Preview uses local speech excerpts and blanks. Manual insertion uses blanks without speech or consent. A template without instructions needs no generation request. The API refuses such requests before reserving a provider attempt.

The sample endpoint accepts a format and a scenario identifier. It matches keywords against fixed fictional turns and uses the same evidence checks and layout renderer. It cannot accept chart data as a transcript, save a note or invoke a provider. It tests structure and missing information. It cannot predict clinical quality or arbitrary writing styles.

## Consequences

Install both additive tables and API grants before deploying the API, then release the editor. Older clients still use SOAP. Roll back Web and API first and retain the table and instruction columns. Check for longer notes and incompatible formats before restoring older limits. Dropping it loses personal formats. No backfill is needed.

Editing or deleting a format never rewrites chart text. There is no revision browser or clinic-wide sharing. If a stale selection fails, refresh the list and choose the current version. Manual care stays available.

## Revisit

Revisit ownership and retention before sharing formats across clinicians or storing historical definition versions.
