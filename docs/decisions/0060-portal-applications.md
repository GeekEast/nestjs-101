# Release each portal as an independent browser application

Status · Accepted

[ADR 0072](0072-in-progress-work.md) adds an operation compatibility check at promotion.

## Context

A Support-only change used to replace the Web image that also served Patient and Clinician. The three experiences already have separate entry URLs and authenticated actors. Rebuilding the same React toolchain or introducing a service per audience would add maintenance without improving their session boundaries.

## Decision

Keep one pnpm workspace for the Web toolchain. Give each application its own entry module, route composition, Vite output, Bazel input graph, Nginx image, Service and GitOps release record. The directory belongs to Patient. The temporary multi-portal entry preserves existing installs during migration. The [delivery decision](0015-web-delivery.md) still governs static assets and the independent backend.

| App | Browser path | Entry under apps/web/src | Shared features |
|---|---|---|---|
| Patient | `/`, `/patient` | `patient/main.tsx` | Account setup, shared booking, visit and record components |
| Clinician | `/clinician` | `clinician/main.tsx` | Visit, video and record components |
| Support | `/support` | `support/main.tsx` | Booking and shared controls, no clinical workspace |

Share session lifecycle, transport and navigation primitives under the Web source root and `portal-core`. Keep the design system and generated REST contract in their existing packages. No application imports another application's private sources. Keep access checks in Nest and follow [the use-case boundary](0058-application-use-cases.md). A build target cannot grant permissions.

Preview remains one private host with one existing API and one data set per PR. Four digests are committed together. Dev uses independent promotions. Retain the two existing hostnames and a local port-forward for Support. Adopt the [migration procedure](../runbooks/portal-apps.md) separately for each environment. The variables default to the existing Web delivery path.

## Consequences

Private code changes invalidate only the affected standalone. Shared input changes may invalidate several. Three bundles repeat some vendor bytes and require two extra Nginx workloads per migrated environment at one replica. Dev dispatch serializes portal promotions to avoid contention. This design needs neither a runtime module loader nor an additional API, CDN or database.

The current portal switch is a full navigation. Preserve URL state and clinic-scoped sessions across reloads. Test the aggregate build until both environments have migrated, then retire its release path separately.

## Revisit

Retire the compatibility target only after all three portal releases, a rollback and a private Preview lifecycle have been verified. Revisit independent package manifests if the apps acquire different toolchains or dependency owners.
