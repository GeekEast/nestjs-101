# Name image inputs before reusing a preview image

Status · Proposed

## Context

A [private preview](0014-private-previews.md) replaces everything on every push. The [publisher](../../.github/workflows/private-preview.yml) builds both images again, removes `preview-ready` so that Argo CD deletes the Application, and tags the API pod with the PR head. A change to one button or one document therefore gives the reviewer a new database, new accounts and an empty queue. Five recent publications spent 46 to 66 seconds building and 98 to 133 seconds publishing after a Cloud preflight of about eight minutes. Keeping the review data matters more than the time.

Dev already publishes the API and Web separately, each with its own [release record](0016-dev-auto-promotion.md). [ADR 0026](0026-selective-checks.md) selects checks from changed paths. Neither states which files can change an image. Both images are built by Docker and pnpm, so a Bazel cache hit is no evidence that an image is unchanged.

## Decision

Keep three names apart.

- A **Git SHA** names a commit. A PR head is one.
- An **input fingerprint** is a SHA-256 over the files that may enter one image at one commit: the Dockerfile, its allowlist and every file the allowlist admits, each with its mode and Git blob.
- An **image digest** names a pushed image. Only the registry supplies it.

[`scripts/ci/components.mjs`](../../scripts/ci/components.mjs) computes the fingerprints of the API and Web images from Git objects. The `impact` job writes them to the PR summary and compares the head with the base and with the previous head. This is implemented, and it reads only. It builds, reuses and deploys nothing.

The allowlists beside the two Dockerfiles stay the single list of image inputs. The script reads each allowlist from the commit it describes. It accepts a file that excludes everything and then allows plain paths, one directory tree or a `*` inside one name. Any other rule gives that commit no fingerprint, and no fingerprint never counts as unchanged.

Every image is built from a checked-out tree, so that the allowlist is what a build receives. Docker ignores the allowlist for a build from a Git address and hands it the whole repository. The preview publisher built that way until it was changed to fetch the head and build from its tree. A [test](../../scripts/platform/private-preview.test.mjs) keeps a Git address out of every workflow and package script. A fingerprint is evidence only for a build from a tree.

The rest is proposed for a later change to the publisher and is not implemented.

- Reuse an image only within one PR and only for an equal fingerprint. Equal inputs on main or another PR are no reason to reuse.
- Write one release record per PR to a `preview-state` branch. It holds the PR head it describes and, for each image, the Git SHA it was built from, its fingerprint and its digest.
- Deploy by digest. The API pod template takes the API digest and nothing that follows the PR head. The PR head and the record head go to an object that no pod references.

Rejected for now: the Bazel graph as evidence for a Docker image, rules_oci because it would replace the release build, PR labels as the record because every revision would create a repository label, and reuse across PRs.

## Consequences

The report costs a second in a job that does not gate merging. A new kind of allowlist rule shows as an unknown fingerprint until the script learns it.

The build difference was measured before the publisher changed. The allowlist admits 50 of 417 tracked files to the API build. A Git address build copied all 417 into the build stage, and the API TypeScript configuration then also compiled the tests. The Web build copied 30 files outside its allowlist. Both images were built both ways from one commit and compared file by file. The compiled API, the dependencies, the Web site and the image configuration were identical. The old API image carried two files from outside the allowlist. The kind rehearsal and the Dev publication always built from a tree, so the rehearsal that allowed a publication exercised a different build from the one that was published. They now build the same way.

A lab on a disposable kind cluster tested the proposed delivery with Argo CD 3.6.7, a matrix of the pull request generator and a Git file generator on a separate branch, and a local Gitea in place of GitHub. The images were stand-ins pinned by digest. The proposal has to meet what the lab found.

| Case                                 | Observed                                                                                                  | Needed                                                                  |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Labelled PR without a record         | No Application and no error                                                                               | The first publication creates the record                                |
| Record deleted while the PR is open  | The Application and its pods are deleted                                                                  | Deleting a record is the teardown                                       |
| Web digest changes, API digest stays | The API pod keeps its identity with no restart. The Web pod is replaced                                   | Pass the API pod only the API digest                                    |
| Head changes, both digests stay      | No pod is replaced                                                                                        | Record the new head so that the preview still names it                  |
| Head moves before the record         | No pod is replaced. The two heads differ in the release object                                            | Verify a preview by the record head and the running digests             |
| An older run writes last             | The preview returns to the older digests                                                                  | Write only for the live head, one writer per PR, and reject a lost race |
| Digest that was never pushed         | The running API pod is removed first and its data is lost                                                 | Write the record after the registry confirms each digest                |
| Truncated record, or a missing field | Running previews stay. No preview updates until the file is repaired, and recovery took up to six minutes | Validate the record before the push                                     |
| Valid record for another PR number   | Only that Application reports an error. Its pods stay                                                     | Keep content checks in the chart                                        |
| Two writers from one tip             | The second push is rejected and succeeds after a rebase                                                   | Retry the write                                                         |
| PR closed or label removed           | The Application is gone within seconds. The record stays in Git                                           | Delete the record on retirement                                         |
| PR reopened or label restored        | The old record is deployed at once without a publication                                                  | Never leave a record that the publisher would not write now             |

A new record was visible after 6 to 180 seconds, because Argo CD caches the branch tip for about three minutes. The lab did not cover GitHub rate limits, a real registry, the shared gateway or more than one node.

Adopting the proposal changes the ApplicationSet on the live cluster, gives the publisher write access to one branch and changes `preview-ready` from "this head is published" to "a current record exists". Each needs its own approval.

## Revisit

Accept or replace this record when the publisher changes. Drop the report if no reuse follows it. Reconsider rules_oci when Bazel builds a release image, and reuse across PRs when preview builds become slow enough to matter.
