# Rehearse independent preview rollouts in kind

Status · Proposed

## Context

The [shadow publisher](0029-shadow-selective-previews.md) checked the two image predictions on five successive heads of [PR #100](https://github.com/GeekEast/nestjs-101/pull/100). A successful prediction cannot prove that a Web change leaves the patient signed in. The preview database and session state live in the API Pod. A single change to its template replaces both.

## Decision

Keep the current ApplicationSet and publisher as the defaults. Exercise a candidate in a disposable cluster with `pnpm cloud:preview-records`. The candidate joins two generators in order.

1. The PR generator retains the author, base and label filters. Its input is an open PR, even when an older record still exists after closure.
2. For each PR the Git generator reads just `previews/pr-<number>.json` from `preview-state`. No file yields no Application. Removing a record can therefore remove its preview. Treat these files as deployment state.

Both chart paths stay on main. Only the Git generator reads the state branch. Each chart receives its own build revision and digest, checks the PR number and pins the image in the fixed repository. The record head is an Application annotation. Keeping it out of the Pod templates lets a newer head describe unchanged images. A chart change on main can still cause a rollout.

We tried a Helm file parameter referencing a second source at another revision of the same repository. The pinned Argo CD repo server rejected those conflicting revisions. The Matrix generator worked with a local Git remote and a synthetic GitHub pull request list.

## Consequences

One unparseable file for an eligible PR stops generation for the entire set. Existing workloads keep serving the last successful revision. Even unrelated updates and deletions can be delayed. The lab triggers this failure, checks that the healthy Pods survive and removes the offending PR from the list. Controller retries can take minutes. The [writer](0028-preview-release-records.md) validates the shape before writing. Branch protection against deletion and force pushes still permits ordinary commits.

The lab checks actual Application status, Deployment images, Pod identities, a synthetic session and cascading deletion. The two image variants of each component differ by a Docker label. The GitHub response and publication sequence are fixtures. The lab does not exercise GitHub authentication, cloud registry access, the shared gateway or Tailscale. The release writer and its formal model are unchanged.

## Revisit

Before a live cutover, address this shared failure boundary, restrict the state writer, and coordinate the publisher and rollout. In particular, keep the previous preview enabled during a build, verify any reused digest in the registry and commit a complete record before enabling a new preview. Check both the recorded head and running digests before announcing readiness or recording a demo. The existing publisher still withdraws readiness on a push and builds both images. Applying the candidate alone would still lose preview data.
