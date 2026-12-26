# Check selective preview publishing in shadow mode before it decides

Status · Superseded

[ADR 0030](0030-preview-record-rehearsal.md) records the switch to selective publication. This shadow path remains available for rollback.

## Context

[ADR 0027](0027-image-input-fingerprints.md) proposes to keep a preview image whose input fingerprint did not change. [ADR 0028](0028-preview-release-records.md) fixes the record that would say so. A wrong reuse leaves an outdated image in front of a reviewer, and nothing in the preview shows it.

Two things make a direct switch risky. The [publisher](../../.github/workflows/private-preview.yml) runs from main only, so a change to it cannot be tried on the PR that makes it. Argo CD still deploys the tag of the PR head, so an image that is not built for a head would be missing.

A digest cannot confirm a reuse either. Two builds of commit `9e3dfe7` without a cache gave different digests for both images. Their content was compared entry by entry on Linux. Of 29,943 entries in the API image and 2,137 in the Web image, three files differed, and each holds the time at which a tool ran: `.modules.yaml` and `.pnpm-workspace-state-v1.json` of pnpm, and `apk.log`. The image configuration was equal.

## Decision

The publisher builds and publishes both images for every head as before. The gate, the build, the tags and the activation do not change. The publishing step gains one line that notes each tag it pushed, and that line cannot fail the step. Three added jobs keep the release record and report what a selective publication would have done. No job of the preview waits for them or reads their result.

| Job | May write | What it does |
|---|---|---|
| `inspect` | Nothing | Fingerprints the head and hashes the content of both images |
| `record` | Repository contents | Checks the prediction and writes the record in the order of ADR 0028 |
| `report` | PR comments | Updates one comment and fails for a missing record or a wrong prediction |

The publishing job gains one step that reads the digest behind each tag and says whether this job pushed it. That step may fail without failing the job.

**Trusted code only.** A `workflow_run` workflow runs from main, and every added job checks out main. `inspect` fetches the head as Git objects into a bare repository and never checks it out. It loads the two images, creates a container of each without starting it and reads the exported files. It has no token that can write and no AWS identity. The workflow token is read-only in the record and cleanup jobs. It receives fingerprints, content hashes and digests as text, checks their form, and loads no image, downloads no artifact and has no AWS identity. Both jobs mint a short-lived token from the existing repository App in the main-only `dev-promotion` environment. Only the Git client uses that token with Contents write. The workflow token reads PR state. The [cleanup](../../.github/workflows/retire-preview-record.yml) is a `workflow_run` workflow too. It starts when the [comment cleanup](../../.github/workflows/retire-preview-comment.yml) of a closed PR or a removed label has completed, and it runs the workflow and the script of main with a token that may write, also for a PR that changed them. It reads nothing of the event that started it, not even a PR number. It lists the records on the branch and removes each one whose PR is closed or no longer opted in. The same job also runs once a day and by hand, without accepting any PR number, so that a record is not left for good when the comment cleanup never started or GitHub did not answer.

**Writer boundary.** A separate branch ruleset restricts creation and updates of `preview-state` to the installed App. Keep force pushes and deletion forbidden in an independent ruleset without bypass. Reusing the promotion App avoids an extra key. The bypass belongs to that identity, so promotion jobs using the same App also have access. Review every change to main that can use this environment. Follow the [writer cutover](../runbooks/private-previews.md#protect-the-state-writer) before relying on that boundary.

**The content hash.** [`image-content.mjs`](../../scripts/platform/image-content.mjs) names an image by every entry of its exported file system: kind, permission bits, owner, path, the SHA-256 of a file or the target of a link. It adds the architecture, the operating system and the configuration. It never reads a time. The three files above are skipped by name. Any other difference counts.

**The check.** A prediction is compared with the image that was built anyway.

| Fingerprint against the record | Content against the record | Report |
|---|---|---|
| No record | | Would have built it |
| Entry without content | | Would have built it. The recorded image is unverified |
| Changed | Changed | Would have built it |
| Changed | Equal | Would have built it. The rebuild changed nothing |
| Equal | Equal | Would have reused it. Confirmed |
| Equal | Changed | Wrong reuse prediction. The `report` job fails |

**The build job is an input.** The fingerprint now includes the text of the `build` job of the publisher: its commands, their platform and arguments and its runner. It is the text of that one job and not of the workflow, so an edit to another job rebuilds nothing. The publisher hashes the job as main has it. The copy in a PR counts only in the read-only report of the `impact` job, where it shows a PR that changes how images are built.

**The record states what was published.** In shadow mode both entries name the PR head as their revision, because both images were built from it. An entry gains a `content` field.

**Content belongs to a digest, or it is not recorded.** A tag is immutable, so a job that finds the tag of its head in the registry pushes nothing, and the registry keeps an earlier image that this run did not measure. A rebuild of the same head can differ from it. The content measured now is therefore recorded only for a tag that this job pushed. For a tag that existed there are two cases.

- The record of this PR names this head and this digest. Its entry was written when that image was measured, and it is kept as it is.
- Anything else. The entry is written without `content`. It names the digest that runs and claims nothing about what it holds. Such an entry is never a baseline: the next head is reported as built, and its own pushed images become the baseline again.

Whether a tag was pushed comes from the step that pushes, and from nothing that is compared afterwards. A time cannot establish which image a digest is.

**A record is a baseline only for its own PR.** A record whose number differs from the PR it is read for is not used, also when it is in the exact form. The report says so, and the publication of that PR replaces the file.

**The comment is written only for a PR that is still eligible.** A closure and a removed label leave the head as it is. The `report` job lists the comments, then asks the PR by the rule of the gate, and writes only when it is open, opted in and at the head of the run. A late report can then not announce a record that the cleanup has removed. The comment of an earlier publication stays as it was after a closure, because the cleanup has no permission to write comments.

The cleanup first ran on `pull_request_target`. GitHub blocks that event in a public repository by default, so the workflow never started. Allowing the event would weaken a repository policy for one job that needs nothing from the event.

Rejected: skipping a build now and adding the tag of the new head to the earlier image, because the first real run would decide what a reviewer sees and the code would go once Argo CD deploys by digest. Running the build from a script on main so that the hashed command is the executed one, because it changes the one job that cannot be tried before merging. Hashing the whole workflow, because every unrelated edit would rebuild both images. Comparing the new build with the pushed image, because the job with the AWS identity would then read the files of a PR image.

## Consequences

Each publication gets one more job that downloads and loads the image archive and hashes both images. The hashing took 12 to 18 seconds on a workstation. Nothing is saved yet.

The `record` job can write any branch that no ruleset protects. It runs one reviewed script and nothing from a PR. A ruleset that forbids a forced push and a deletion of `preview-state` is planned and is not part of this change.

The limits of the check.

- It compares with the previous publication of the same PR and with nothing else.
- The list of skipped files comes from two builds on one machine. A new file of that kind shows as a wrong prediction. The `image-content` artifacts of both runs show which file it is.
- A tag that existed without a matching entry leaves that image without a baseline until the next head. This follows an opt-out and a new opt-in at one head, and a publication that failed between the two pushes.
- A job that pushed a tag and could not note it reports the tag as existing. The entry is then written without `content`, which costs one comparison and confirms nothing wrongly.
- The cleanup after a closure starts from a workflow that a PR can change or remove, and a record whose PR cannot be asked stays while that run fails and says so. A record that is left behind names a closed PR and deploys nothing. The daily run removes it, at the latest a day later.
- GitHub turns a schedule off in a public repository after 60 days without activity. The cleanup after a closure and the manual run still work then.
- A manual run can be started for any branch. Only a run for main does anything.
- A head without a fingerprint, such as one with an unsupported allowlist rule, gets no record, and the report says that none was written.
- The runner label is an input. The version of Docker on that runner is not.
- The added steps are tested as the runner would run them, against stand-ins for GitHub, AWS and Docker, and the two `inspect` steps also ran against real images. The jobs themselves first run after this change is on main.

## Revisit

Revisit when the reports have confirmed publications after a change to documents only, to the Web, to the API and to an input of both, and a cleanup. Then decide about deploying by digest and skipping builds, and whether the record still needs `content`.
