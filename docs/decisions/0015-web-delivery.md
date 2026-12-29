# Release the Web client independently and mirror versioned assets

Status · Accepted

Web and API still ship independently. [ADR 0030](0030-preview-record-rehearsal.md) allows an unchanged Preview image to keep its digest across heads. [ADR 0049](0049-bazel-release.md) defines how to build each release layer.

## Context

[Dev delivery](0011-dev-delivery.md) pins one backend release across HTTP, migration, relay and worker roles. A browser release should be reversible without migrating the database or restarting those processes. An external CDN would make preview bundles readable outside the [private network](0013-private-dev-ingress.md).

## Decision

Keep pnpm, TypeScript project references and the [workspace graph](../generated/workspaces.md). Define explicit inputs and outputs for each build. Web consumes a small browser client. The backend retains ownership of OpenAPI, authentication, clinic scope and business decisions. Defer Bazel until profiling justifies the additional toolchain. No shared UI or configuration workspace until an actual second consumer exists.

Publish two immutable OCI images. Each release record pins the image digest and chart revision. Each has a separate Argo project, ApplicationSet, Deployment and Service. Reuse the registry and publisher role. Review changes to either publisher as privileged. Changes to shared toolchain inputs can build both images. Each promotion still requires a separate decision.

Use the same Nginx image and Helm chart across Dev and Prod. Nginx serves the shell and routes same-origin API requests. Preview uses its existing trusted edge for API routing and denies Web pod egress. One preview Application pins both workloads to the same PR head. This expands [the preview decision](0014-private-previews.md) to two pods. Temporary state stays in the API pod.

Production can mirror hashed JS and CSS from the approved image into a private regional S3 bucket. A dedicated CloudFront distribution signs origin requests. Its viewer URLs are public. Keep HTML, source maps, runtime configuration, API responses and credentials out of this origin. Nginx substitutes the validated distribution hostname into HTML at startup. A private Dev or preview supplies no hostname and serves assets locally. This is an explicit edge delivery exception to [environment parity](0010-environment-parity.md). Exercise both modes in kind, then verify real origin access, CORS and bytes before production activation.

## Consequences

Two resource-local Trivy exceptions apply only to this public asset mirror. AWS-0132 accepts SSE-S3 instead of a separately billed customer key for published bundles. AWS-0011 accepts a distribution without WAF because the only origin grants signed reads for JS and CSS and receives no cookies or query strings. Unwanted download traffic can still generate costs. Review traffic and spending before launch. Withdraw both exceptions before expanding the content boundary or adding dynamic origins.

Independent rollback requires backward-compatible APIs. An old browser tab may reference an older chunk. Retain old CDN keys and reject overwrites. Private deployments have no shared asset archive and may need a page reload across upgrades. Additional pods consume cluster capacity. Sharing ECR simplifies bootstrap but does not isolate publisher permissions. OAC protects origin access. It cannot keep distributed JavaScript private.

## Revisit

Separate registries when publishing authority changes. Consider a fully static origin if the private edge is retired. [ADR 0025](0025-bazel-foundation.md) replaces the Bazel deferral above. The release boundaries here still apply. See the [release and recovery procedure](../runbooks/web-delivery.md).
