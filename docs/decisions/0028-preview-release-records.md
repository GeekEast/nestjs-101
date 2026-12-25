# Write preview release records in one fixed order

Status · Proposed

## Context

[ADR 0027](0027-image-input-fingerprints.md) proposes one release record per PR on a `preview-state` branch, so that a preview can keep an image whose inputs did not change. The record then decides what runs. A lab on a disposable cluster showed three ways to get it wrong. A publication for an old head that finished last put the preview back on old images. One malformed record stopped every preview until it was repaired. A record that outlived its PR was deployed again when the PR reopened.

Several publications can run for one PR, and they do not finish in the order they started. The branch and the PR are two separate things to read, and neither read is atomic with a push.

## Decision

[`scripts/platform/preview-record.mjs`](../../scripts/platform/preview-record.mjs) holds the record and the only two ways to change it. No workflow calls it yet, and the `preview-state` branch does not exist.

A record is the file `previews/pr-<number>.json`. Its keys sit under `release`: the PR number, the head it describes and, for each image, the Git SHA it was built from, its input fingerprint and its digest. It is written in one exact form. Any other shape, a missing or an extra key, a tag in place of a digest or a short SHA is refused before a branch is touched.

A publication writes its record in this order.

1. Read the tip of the branch.
2. Ask whether the PR is open, opted in and still at the head of this publication. If not, stop and write nothing.
3. Push a commit on the tip from step 1 without force. If the remote rejects it, start again at step 1.
4. Ask again. If the PR closed meanwhile, remove the record by the cleanup below.

A cleanup follows the same order. It reads the tip, asks, and removes the record only for a PR that is closed or no longer opted in.

The order of steps 1 and 2 matters. A publication that asks first can pass with an old head, read a tip that already holds a newer record and replace it. Step 4 exists because a PR can close after step 2, and its cleanup can run before step 3 and find nothing to remove.

[`Release.tla`](../../formal/preview/Release.tla) checks this order for one PR with two overlapping publications, a second head, failures before the push, a closure, a reopening and a write by another PR. It holds four rules: a record never returns to an older head, a recorded image was built from the inputs of the recorded head, a write never removes the record of another PR, and once every publication and cleanup has finished a closed PR has no record. Five changed variants must each break one rule: no head check, the check before the read, a write without the tip, reuse without an equal fingerprint, and no second look.

Rejected: a lock on the branch, because a publication that stops would hold it. A forced push of the whole tree, because it removes the records of other PRs. A sequence number in the record, because a repeated run would carry an old number for a new head.

## Consequences

The record is a library with tests and has no effect on a preview yet. The publisher will need write access to one branch when it adopts it.

The model has limits. A publication that stops between its push and its second look can leave a record for a closed PR, so the deployment must keep asking for an open, opted-in PR and must not take a record alone as a reason to deploy. The model has one image and two heads, and the head never returns to an earlier commit. It checks safety only. It does not show that a record ever catches up with the head.

The [tests](../../scripts/platform/preview-record.test.mjs) run the same rules against the script: 2,000 generated histories on a branch in memory, races against a real Git repository and four separate processes that write at once. The generated histories interleave whole operations before each step of another. They do not interleave two operations step by step, which only the model covers.

## Revisit

Revisit when previews need a third image, when a record must survive a closed PR, or when the publisher cannot get write access to a branch of its own.
