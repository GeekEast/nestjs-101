# Building with Bazel

Bazel builds `packages/contracts` and `packages/api-client` beside the pnpm build, and runs the client tests. pnpm remains the release path and the everyday command set. See [ADR 0025](../decisions/0025-bazel-foundation.md) for the reasons and the [learning lab](../labs/bazel.md) for concepts and experiments.

```mermaid
flowchart LR
  Lock[pnpm-lock.yaml] --> RJ[rules_js]
  Mod[MODULE.bazel] --> Node[Node.js toolchain]
  RJ --> TS[TypeScript and type packages]
  Src[Package sources and tsconfig chain] --> T["contracts and api-client targets"]
  Node --> T
  TS --> T
  T --> Out[.bazel/bin]
  T --> Tests[client tests]
  Src --> P[pnpm build]
  P --> Dist[dist]
  Out --> C{compare.mjs}
  Dist --> C
  Dist --> Rel[Release images]
```

## Setup

You need Git and Bazelisk. Bazelisk reads `.bazelversion` and downloads that Bazel release. Bazel downloads its own Node.js and TypeScript. A pnpm install is unnecessary for Bazel itself.

On Windows use `winget install --id Bazel.Bazelisk` or `scoop install bazelisk`. Rules that run shell scripts need Git for Windows. WSL and administrator rights are unnecessary. On Linux or macOS install a [Bazelisk release](https://github.com/bazelbuild/bazelisk/releases) and check its hash. The [workflow](../../.github/workflows/bazel.yml) shows the hashes CI uses.

```sh
bazelisk test //packages/...
```

This builds every migrated package and runs its tests. Use `bazelisk build //packages/contracts:contracts` for one target. Outputs appear under `.bazel/bin/packages/<name>/dist`. The first run needs network access. Put personal flags in `user.bazelrc`, which Git ignores.

## Where each fact lives

| Fact | Owner |
|---|---|
| Bazel release | `.bazelversion` |
| Rule sets and Node.js toolchain | [MODULE.bazel](../../MODULE.bazel) |
| Resolved modules and Node.js hashes | [MODULE.bazel.lock](../../MODULE.bazel.lock), written by Bazel |
| npm packages and TypeScript release | [pnpm-lock.yaml](../../pnpm-lock.yaml) |
| Flags shared by everyone | `.bazelrc` |
| Directories Bazel must not read as packages | [REPO.bazel](../../REPO.bazel) |
| Targets | `BUILD.bazel` next to the code it builds |

## Conventions

- Name the main target after its directory, for example `//packages/contracts:contracts`. Declare sources, configuration and dependencies in the same package.
- Use `ts_project` with `transpiler = "tsc"`. Mirror the options that change outputs. Linux validates them against `tsconfig.json`.
- Add npm dependencies to the workspace manifest with pnpm first. Then reference `:node_modules/<package>`.
- List `package.json` in the `ts_config` deps when the package uses `NodeNext`. The compiler reads its `type` field.
- Run an existing Node.js test with `js_test`. List the built package and `package.json` in `data`. Keep the pnpm test script working.
- Never read `dist` or a host `node_modules`. Do not wrap a pnpm script in a `genrule`.
- Add each migrated package to `scripts/bazel/compare.mjs` with a small consumer, and to the pnpm step in the workflow.
- Build `//packages/...` for now. `//...` fails until every workspace package linked at the root has a Bazel package target.

To change Node.js, update `package.json` as [CONTRIBUTING](../../CONTRIBUTING.md#updating-runtime-pins) describes, then set `node_version` in `MODULE.bazel` and run `bazelisk mod deps --lockfile_mode=update`. Commit both Bazel files. Update Bazel and rule sets by hand and review their release notes. Renovate does not track them.

## Known limits

- **Windows has no sandbox, so it can pass a broken build.** We removed `@types/node` from `deps` after a successful build. Windows compiled anyway because the old link was still in the output tree. It failed only after `bazelisk clean`. Linux rejected the same change at once. A false pass also enters the local disk cache. Treat Linux CI as the authority on declared dependencies. An undeclared relative import failed on both platforms because `rules_js` copies only declared sources.
- **Only Linux proves an offline compile.** CI reruns the compiler and tests in a network namespace with only loopback through `scripts/bazel/offline.sh`. The Windows job disables Bazel downloads. A compiler process there could still open a connection.
- **Host paths leak into Windows actions.** The action environment contains the Git for Windows location. A different location changes the action key and misses the cache.
- **Windows skips option validation.** The rule compares `dist\tsconfig.tsbuildinfo` with `dist/tsconfig.tsbuildinfo` and fails. Linux CI validates the same targets. Remove the `select` when upstream handles separators. `//packages/api-client:usage` skips validation everywhere, because the rule cannot match an `outDir` inherited by a nested tsconfig. That target emits nothing.
- **Bootstrap trust.** Bazelisk downloads Bazel over HTTPS. The repository pins the version, not the Bazel binary hash. The Node.js hashes were recorded from nodejs.org on first use.
- **Reproducibility is only partly tested.** CI proves parity with pnpm on each platform separately. It does not compare Linux output with Windows output. `tsconfig.tsbuildinfo` differs because it records compiler paths. It is never imported.
- **Telemetry.** `rules_ts` includes a vendor usage reporter that is on by default. `.bazelrc` turns it off and a test checks the line.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Git Bash reports an invalid label such as `/packages/contracts` | MSYS rewrites `//`. Use PowerShell or set `MSYS_NO_PATHCONV=1` |
| `attribute … does not match compilerOptions` | Update the mirrored option in `BUILD.bazel` |
| `Cannot find module` for a file that exists | Add it to `srcs`, or add the package to `deps` |
| CI says the module lockfile is out of date | Run `bazelisk mod deps --lockfile_mode=update` and commit the lockfile |
| A removed output is still in `.bazel/bin` | Bazel leaves undeclared old files there. Run `bazelisk clean` before comparing directories |
| Path too long on Windows | Enable Win32 long paths, or put `startup --output_user_root=C:/b` in `user.bazelrc` |
| Permission denied while replacing outputs on Windows | An editor or scanner holds the file. Close it or run `bazelisk shutdown` and retry |
| Windows passes and Linux CI reports a missing module or type | An undeclared dependency was left in the Windows output tree. Declare it, then confirm with `bazelisk clean` and `--disk_cache=` |
| Something looks stale | Run the build with `--explain=explain.log --verbose_explanations`. Use `bazelisk clean --expunge` last, since it discards evidence |

The disk cache lives in `~/.cache/careflow-bazel` and has no size limit. Delete that directory at any time to reclaim space.

## Rollback

1. Revert the Bazel PR. The pnpm build, images and deployments do not use any of its files.
2. Run `bazelisk clean --expunge` before removing the files, then delete `~/.cache/careflow-bazel`.
3. Mark ADR 0025 Superseded with a replacement decision.
