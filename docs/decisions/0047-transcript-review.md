# Review bounded speech before drafting a clinical note

Status · Accepted

## Context

The [speech lab](0043-template-notes.md) keeps the last 240 final statements for an active arrival. A microphone label does not establish identity. The [synthetic evaluations](../engineering/clinical-note-evals.md) exposed errors in dosage transcription and missing role attribution. Retaining entire consultations would change the privacy boundary.

## Decision

Extend the draft request from ADR 0043 with an optional reviewed range. The assigned clinician can correct wording, supply a role for one final statement or exclude it from this draft. Resolve every change against the original arrival and an absolute offset shared through the existing ephemeral peer snapshot. A shifted or incomplete range fails before inference. Older clients can still submit the arrival and template alone.

Preserve microphone provenance. Send only included, corrected words, microphone metadata and explicit per-turn attribution to the provider. Treat speech as untrusted. Return original wording alongside corrected citations to the clinician. Only reviewed text can be added to unsaved internal notes. Patient summaries remain separate. Keep review state in memory and clear it with the speech session. Keep local worksheets offline.

## Consequences

Roll out the API first. A missing offset disables review controls. No migration, audio store or new provider is required. The clinician can add a reviewed range and continue with newer speech while the original capture window advances. Statements outside the window cannot be recovered. A partial draft requires manual reconciliation. The 15-second cooldown still applies.

Evidence belongs to a section of the original draft. A unique passage can select that section. Manual editing disables automatic linking. Numeric dose checks are literal and can flag equivalent wording. They cannot prove support for a claim. See the [exercise](../runbooks/web-delivery.md#review-speech-and-verify-evidence). Revert Web before the API to roll back.

## Revisit

Revisit retention and notice scope before cross-session editing, delegating review or retaining transcripts. Revisit sentence-level links only with a provider contract that returns finer evidence.
