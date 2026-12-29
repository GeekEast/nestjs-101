# Adopt Bazel one build target at a time

Status · Accepted

The initial migration stages below are complete. [ADR 0026](0026-selective-checks.md) introduced selective CI. [ADR 0049](0049-bazel-release.md) made Bazel a required check and the release compiler.

## Context

[ADR 0015](0015-web-delivery.md) deferred Bazel until profiling justified it. Profiling does not show slow compilation. On the maintainer's Windows machine all six TypeScript projects build in about four seconds, and an unchanged build takes about 0.1 seconds. The cost sits in selection. Path filters publish both images when `package.json` or the pnpm lockfile changes, and one PR head pins both workloads in a preview, so a Web-only commit can replace the backend and reset its temporary database. We need a dependency graph that can answer what a change affects. The project is also a learning environment, and that forms part of the investment case.

## Decision

Adopt Bazel as the long-term build system and migrate in reviewed phases. This replaces only the Bazel deferral in ADR 0015. Its release boundaries stand.

- Phase 1 compiles `packages/contracts` with `rules_ts`. The pnpm build stays the release path, the reference and the rollback.
- pnpm keeps ownership of dependency resolution. Bazel translates `pnpm-lock.yaml` and reads the TypeScript release from it. There is no second npm graph.
- Bazel owns its Node.js toolchain. A test keeps that pin equal to `package.json`.
- Bazelisk is a separate bootstrap tool. An npm dependency would change the root manifest and lockfile, which publishes and promotes both applications.
- CI runs a separate workflow on Linux and Windows. It is not a required check yet.
- No remote cache, remote execution, selective CI or selective deployment in this phase.

Nx and Turborepo were considered and skipped to avoid a second migration. Wrapping `pnpm build` in a `genrule` was rejected because it hides the graph this work exists to expose.

## Consequences

Bazel is slower than `tsc -b` for this package today. See the [measurements](../labs/bazel.md#measured-results). Contributors who do not touch the Bazel files need no new tools. Node.js upgrades now touch `MODULE.bazel` and its lockfile, so a Renovate Node.js PR fails `pnpm check` until someone updates them. Options in `tsconfig.json` are mirrored in `BUILD.bazel` and validated on Linux. A cache hit says that an output can be reused. It does not show that a deployed workload may stay unchanged.

To roll back, follow [the procedure](../engineering/bazel.md#rollback). Nothing in the release path depends on Bazel.

## Revisit

Stop or change direction if `apps/api` cannot preserve decorator metadata, if Windows needs WSL for daily work or if the rule sets stop supporting our pnpm lockfile. Decide on required status after Phase 2 has stable CI history. Consider a remote cache only when measured CI rebuild time justifies its security boundary.
