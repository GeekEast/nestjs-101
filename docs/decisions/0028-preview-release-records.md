# Write preview release records in one fixed order

Status · Proposed

## Context

[ADR 0027](0027-image-input-fingerprints.md) proposes one release record per PR on a `preview-state` branch, so that a preview can keep an image whose inputs did not change. The record then decides what runs. A lab on a disposable cluster showed three ways to get it wrong. A publication for an old head that finished last put the preview back on old images. One malformed record stopped every preview until it was repaired. A record that outlived its PR was deployed again when the PR reopened.

Several publications can run for one PR, and they do not finish in the order they started. The branch and the PR are two separate things to read, and neither read is atomic with a push.

## Decision

[`scripts/platform/preview-record.mjs`](../../scripts/platform/preview-record.mjs) holds the record and the only two ways to change it. [ADR 0029](0029-shadow-selective-previews.md) lets the publisher write it in shadow mode, and the first publication creates the `preview-state` branch.

A record is the file `previews/pr-<number>.json`. Its keys sit under `release`: the PR number, the head it describes and, for each image, the Git SHA it was built from, its input fingerprint and its digest. An entry may also hold a hash of the content of that image without timestamps. It does so only when the publication that wrote it measured the image behind the digest. It is written in one exact form. Any other shape, a missing or an extra key, a tag in place of a digest, a short SHA or a list in place of a text is refused before the branch is read.

A publication writes its record in this order.

1. Read the tip of the branch.
2. Ask whether the PR is open, opted in and still at the head of this publication. If not, stop and write nothing.
3. Push a commit on the tip from step 1 without force, also when the same record is already there. If the remote rejects it, start again at step 1.
4. Ask again. If the PR closed meanwhile, remove the record by the cleanup below.

A cleanup follows the same order. It reads the tip, asks, and removes the record only for a PR that is closed or no longer opted in.

The order of steps 1 and 2 matters. A publication that asks first can pass with an old head, read a tip that already holds a newer record and replace it. Step 4 exists because a PR can close after step 2, and its cleanup can run before step 3 and find nothing to remove. Step 3 commits an equal record again because a cleanup can read the tip, see the PR opted out and wait. If the label returns and the publication leaves the tip where it is, that cleanup still pushes and removes the record of an eligible PR. A new tip makes the remote reject it, and it asks again.

A publication answers with one of four words. `stale` means that nothing was written. `written` means that the record is on the branch and the PR was at this head when it was asked last. Only this answer lets a caller activate or announce a preview. `withdrawn` means that the PR closed after the write and the record is gone. `superseded` means that the record is on the branch and the PR is no longer at this head, because it moved on or because it reopened during the cleanup of step 4 and changed again. The caller announces nothing. The publication of the current head replaces the record, and the cleanup of a closure removes it.

[`Release.tla`](../../formal/preview/Release.tla) checks this order for one PR with two overlapping publications, a second head, failures before the push, a closure, a reopening and a write by another PR. It holds five rules: a record never returns to an older head, a recorded image was built from the inputs of the recorded head, a write never removes the record of another PR, once every publication and cleanup has finished a closed PR has no record, and a cleanup never removes the record of a publication that pushed after the PR last closed. Six changed variants must each break one rule: no head check, the check before the read, a write without the tip, reuse without an equal fingerprint, no second look, and no commit for an equal record.

Rejected: a lock on the branch, because a publication that stops would hold it. A forced push of the whole tree, because it removes the records of other PRs. A sequence number in the record, because a repeated run would carry an old number for a new head.

## Consequences

The record decides nothing about a preview yet. One job of the publisher and one cleanup job have write access to the repository to keep it.

The model has limits. A publication that stops between its push and its second look can leave a record for a closed PR, so the deployment must keep asking for an open, opted-in PR and must not take a record alone as a reason to deploy. The model has one image and two heads, and the head never returns to an earlier commit. It checks safety only. It does not show that a record ever catches up with the head.

The last rule covers a publication that saw no closure after it read the tip. One that overlaps a closure and a reopening can answer `written` for a record that the cleanup of that closure removed afterwards. This relies on two triggers that exist today: a reopening or a returning label starts a publication of its own, and every closure starts a cleanup after it.

The [tests](../../scripts/platform/preview-record.test.mjs) run four of these rules against the script: 2,000 generated histories on a branch in memory, races against a real Git repository and four separate processes that write at once. The generated histories interleave whole operations before each step of another. They do not interleave two operations step by step, which only the model covers.

Only the model checks that a recorded image was built from the inputs of the recorded head. The script does not decide about reuse yet, and every generated record matches its head, so a wrong decision could not fail a history. When the publisher reuses images, its histories must track the real build inputs on their own and include a control that reuses an image after an input changed.

## Revisit

Revisit when previews need a third image, when a record must survive a closed PR, or when the publisher cannot get write access to a branch of its own.
