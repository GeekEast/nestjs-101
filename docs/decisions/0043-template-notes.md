# Separate provider consent from local speech and resolve note templates on the server

Status · Accepted

Later decisions extend draft requests with [personal template revisions](0045-personal-note-templates.md) and [reviewed transcript ranges](0047-transcript-review.md). [ADR 0044](0044-in-person-notes.md) requires separate consent for a shared room microphone.

## Context

The private video lab needs live transcription with speaker changes inside a microphone and a structured draft that clinicians can check. Local speech consent covers neither external audio processing nor overseas text processing. Different visit types may later need different note layouts.

## Decision

Use a new arrival-scoped notice, `oak-astra-v1`. Keep [local speech](0041-dev-speech.md) available without provider credentials. In private Dev the API alone reads both keys. The granted subscriber gets only the speech key over IPC. Open a Speechmatics [Oak](https://docs.speechmatics.com/speech-to-text/models) AU WebSocket for each microphone. Request speaker diarization and finalise after pauses or bounded intervals. Scope voice labels to a publication and keep the authenticated microphone attribution separate. Never treat a voice label as a verified person.

Accept only an arrival and a server-known template ID from the assigned clinician. SOAP is the first versioned definition. Derive the instructions, strict response shape, section order and evidence display from that definition. Send only the bounded final transcript with microphone and voice labels to GPT-6.3 Astra via Responses with `store: false`. Reject malformed sections and out-of-range source references. Use the existing clinician review and private save path. Keep patient summaries separate.

Check authority before sending, during generation and before returning results. Throttle generation across replicas. Withhold invalidated results. Preserve the manual workflow on provider failure and never switch providers under an existing grant.

## Consequences

This is a synthetic-only lab. Each microphone consumes streaming credits. Each generation uses model credits. OpenAI may process text outside Australia and [provider retention](https://developers.openai.com/api/docs/guides/your-data) may still apply. Withdrawal stops further processing in CareFlow but cannot recall data already sent. CareFlow does not record audio or persist raw transcripts. Only the most recent 240 final fragments are available for drafting. Missing speech, diarization errors and unsupported claims require human review even with valid source references.

## Revisit

Before allowing custom templates, add clinic-scoped ownership, versioning and validation of section definitions. Never accept an arbitrary prompt in the generation request. Revisit retention, consent, session limits and residency before any use outside the synthetic video lab.
