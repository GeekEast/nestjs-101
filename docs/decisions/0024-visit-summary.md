# Publish the reviewed consultation summary at completion

Status · Accepted

## Context

A patient's ability to read a chart used to expose internal notes, including in a prescription request response. A clinician must be able to save a draft, see what the patient will read and close exactly that version. See [the clinic boundary](0002-multi-tenancy.md).

## Decision

Keep the notes, summary, optional follow-up and draft revision in the existing chart JSON. A single allowlist applies to chart reads and edit responses. The assigned clinician receives internal notes and drafts. For the patient the legacy notes string is empty, and summary fields appear only on completed visits. No clinical text enters audit or lifecycle facts. Never derive a summary from old notes.

The visit lock serializes edits and completion. Web saves all three fields together against the last read revision. Once versioned, a draft requires the current revision for every subsequent save and completion. Completing requires nonblank notes, a nonblank summary for a versioned draft and no pending prescription. Its existing transaction also freezes the chart, records the fact and creates the invoice. Older notes-only API exercises can still complete unversioned charts.

The authenticated visit list reads completed appointments and their final fact timestamps. The query uses the writer database so a completed visit is visible even when activity delivery lags. Detail expansion is a separately authorized and audited chart read. The participant indexes narrow the search before sorting. Offset pages can shift if another visit finishes between reads.

## Consequences

The two partial indexes need a short write lock at lab scale. Existing charts need no backfill. Apply the additive migration and finish rolling the API before using new fields. Older APIs return raw charts, so avoid entering any data during a mixed rollout. A new client talking to an older API may see an unavailable list or rejected draft. Roll back Web independently if necessary. Retain the filtering API and fix it forward. Removing the indexes only affects query cost.

Use synthetic data only. This training policy does not establish real-world clinical records access rights.

## Revisit

Reconsider the frozen chart model for signed amendments, multi-author editing, record exports or a change in patient access policy. Introduce a stable cursor if concurrent arrivals make offset navigation unreliable.
