# Use a consent-bound shared microphone for in-person visits

Status · Accepted

## Context

An in-person booking already freezes a practice and its address. A patient checks in on their own device at that site. They need to know when to meet the clinician, without joining a media call. One room microphone may hear several people. Its owner does not identify the speaker.

## Decision

Show the booked location in both portals and confirm it at patient check-in. This is self-reported arrival. No location tracking or new queue is needed. The existing arrival lock, assigned clinician, intake, completion, invoice and history apply.

Use the same short-lived LiveKit room lifecycle and API transport as [video](0037-video-consultations.md). The immutable booking mode disambiguates the existing media timestamps and local or provider decision columns. No schema change. The new room notices are distinct from video, versioned, audited and required for every shared microphone ticket. Old clients cannot open it. Phone visits remain ineligible.

Ask once after the visit starts. Only the patient can decide on their portal. A grant does not turn on the microphone. The clinician starts capture explicitly. Check the grant again after provisioning. Only the first confirmed opening starts a subscriber. Give the clinician a room-scoped microphone-only publisher with no subscription. The patient receives neither media access nor speech. Stop capture on tab hide. Stopping the microphone allows review. Ending AI notes, withdrawal, completion and timeout close the processing window. Already reviewed text may remain. A failed subscriber requires manual notes.

[Provider processing](0043-template-notes.md) uses one Oak stream. Preserve temporary voice labels in the transcript and evidence. Never assign clinical roles from those labels. The local recognizer has no diarization or generative model. Its editable SOAP worksheet includes selected speech to review, without assigning roles or inventing findings.

## Consequences

The clinician must obtain agreement from others present, monitor the room and check every suggestion. The lab uses synthetic data only. The app cannot establish who was physically present. Keep raw speech out of persistent storage. No patient device, refusal or microphone failure may block manual care.

Deploy the API before relying on the new UI. During a mixed rollout, old instances may reject new actions. Finish active sessions before rollback.

## Revisit

Revisit the shared columns if a visit can switch mode or repeat consent.
