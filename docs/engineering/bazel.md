# Building with Bazel

Bazel compiles both release layers and their workspace dependencies. pnpm owns dependency resolution, local development, Storybook and integration and browser tests. See [ADR 0049](../decisions/0049-bazel-release.md), [ADR 0025](../decisions/0025-bazel-foundation.md) for the reasons and the [learning lab](../labs/bazel.md) for concepts and experiments.

```mermaid
flowchart LR
  Lock[pnpm-lock.yaml] --> RJ[rules_js]
  Mod[MODULE.bazel] --> Node[Node.js toolchain]
  RJ --> TS[TypeScript and type packages]
  Src[Package sources and tsconfig chain] --> T["contracts, api-client, ui, api and web targets"]
  Node --> T
  TS --> T
  T --> Out[.bazel/bin]
  T --> Tests[unit tests]
  Src --> P[pnpm build]
  P --> Dist[Local dist]
  Out --> C{compare.mjs}
  Dist --> C
  Out --> Layers[API and Web layer targets]
  Layers --> Kit[BuildKit]
  Kit --> Rel[Release images]
```

## Setup

You need Git and Bazelisk. Bazelisk reads `.bazelversion` and downloads that Bazel release. Bazel downloads its own Node.js and TypeScript. A pnpm install is unnecessary for Bazel itself.

On Windows use `winget install --id Bazel.Bazelisk` or `scoop install bazelisk`. Rules that run shell scripts need Git for Windows. WSL and administrator rights are unnecessary. On Linux or macOS install a [Bazelisk release](https://github.com/bazelbuild/bazelisk/releases) and check its hash. The [workflow](../../.github/workflows/bazel.yml) shows the hashes CI uses.

```sh
bazelisk test //apps/... //packages/...
```

This builds every migrated package and runs its tests. Use `bazelisk build //packages/contracts:contracts` for one target. Outputs appear under `.bazel/bin/<workspace>/dist`. Integration tests that need PostgreSQL or SQS, the Storybook build and the browser tests still run through pnpm. The first run needs network access. Put personal flags in `user.bazelrc`, which Git ignores.

## Build release images

The [standalone portal targets](../runbooks/portal-apps.md) use independent inputs and output directories. Keep the existing Web target during the transition.

On a Linux amd64 host with Docker BuildKit, run from the root:

```sh
bazelisk run --config=ci //:api_image -- careflow:trial
bazelisk run --config=ci //:web_image -- careflow-web:trial
```

Each target passes only its tar via the named `artifacts` build context. The API uses pnpm to install and lay out production dependencies, including native modules. It does not run the pnpm compiler. BuildKit packages the final image locally. Registry login and promotion remain separate.

On Windows with Linux containers or in the unprivileged Preview builder, use `docker build -t careflow:trial .` and `docker build -f apps/web/Dockerfile -t careflow-web:trial .`. A BuildKit layer shared by both compiler stages downloads the pinned Bazel binary before the source copy. On the same builder the second stage can reuse repository downloads. Keep the action cache, output tree and credentials outside that mount. A hosted private Preview starts on an isolated runner with no shared GitHub cache.

Without the named context each Dockerfile builds the same `//:api_layer` or `//:web_layer` in its own compiler stage. Only allowlisted inputs are sent. The compiler needs network access for its first fetch. Offline CI covers compilation after fetching, not a cold image build.

| Exercise | Images built | What runs |
|---|---|---|
| Local `pnpm cloud:check` | API and combined Web | [kind](../../scripts/platform/kind.mjs) exercises both charts |
| [Cloud preflight](../../.github/workflows/cloud.yml) on Linux | API, combined Web and [three portal targets](../runbooks/portal-apps.md) | [Portal checks](../../scripts/platform/portal-images.mjs) exercise the standalone builds. The kind harness receives `--built` for the API and combined Web |

CI builds the images with one Bazel server and stops it before starting the cluster. The kind job can read the protected main cache and cannot save it.

GitHub Actions restores two kinds of cache. Linux can reuse the latest matching action archive across commits. Windows skips the action archive because extracting thousands of files and then materializing them again took longer than running the tests locally. Both platforms reuse downloaded, content-addressed dependencies under an exact OS, architecture and lockfile key. Expanded repository trees, application output trees and credentials stay out of the download archive. Only main pushes save successful builds. Inspect the restore log and Bazel action hit counts separately. To troubleshoot an invalid archive, change the cache namespace in both workflows and rebuild. A cache miss changes build time only. No remote executor is configured.

The [workspace settings](../../.bazelrc) request top-level outputs and let Bazel restore other inputs when an action needs them. Keep the workspace TypeScript output paths explicit. A downstream target can hit the cache without writing every declaration next to its JavaScript. Requiring those files preserves the consumer comparison and the API layer. A cached portal build can now skip writing hundreds of intermediate npm trees. The first uncached edit can still pay for its inputs. Use `--remote_download_outputs=all` on one invocation to inspect all intermediates.

On a fresh hosted Windows runner, fetch the suite's target dependencies and then run all tests once with `--nofetch --disk_cache=`. A stale workspace can hide missing dependencies. Keep the isolated Linux rerun as the authoritative offline check. A manual run of [Bazel builds](../../.github/workflows/bazel.yml) also compares two clean API builds on Linux. It copies only the downloaded archives into the second trial, with no action cache in either trial. The second run may benefit from host file caching.

Run [the disk cache comparison](../labs/bazel.md#compare-disk-cache-restores) on a quiet host before changing output policy. Check both restored file contents and work avoided. This experiment covers local Bazel actions. Inspect [CI performance history](testing.md#bazel-performance-history) for archive transfer, test and image check durations.

The [release script](../../scripts/bazel/release.sh) starts the API dependency stage while Bazel analyzes the build. Both use the same local Docker builder. The final image target resolves dependencies even if warmup fails. Look for `Bazel timings` in Linux image jobs. Repository time combines overlapping fetch intervals and includes repository setup. It overlaps Bazel analysis and does not measure pure network time. Never publish raw traces.

The Linux and Windows jobs feed one required `bazel-gate`. The path planner and PR impact audit are mandatory on source PRs. A selected build cannot silently skip a platform. For the optional comparison, run the Bazel tests, `pnpm install --frozen-lockfile`, `pnpm build` and `node scripts/bazel/compare.mjs` on the same machine.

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
- Add every tsconfig named under `references` to the `ts_config` deps. Windows does not notice a missing one. Linux does.
- Run an existing Node.js test with `js_test`. List the built package and `package.json` in `data`. Keep the pnpm test script working.
- Expose a workspace package to others with a `js_library` named `pkg`. Consumers then depend on `:node_modules/@careflow/<name>`. A consumer compiles again only when the declarations change.
- An application can depend on `:node_modules`, which holds exactly what its manifest declares. This avoids a second dependency list. List dependencies one by one when development tools in the same manifest would otherwise rebuild a library, as in `packages/ui`.
- Use `npm_package` for `pkg` when consumers need files beyond the compiled output, as in `packages/ui`. It produces a directory with exactly the declared files, and the parity check installs that directory. Include every file that a condition in `exports` names and every file that a consumer's tools scan. The Vite development server loads `src/index.ts`, and Tailwind reads `src/*.tsx` to decide which styles to generate.
- When a third-party package imports something it does not declare, add that one package to `public_hoist_packages` in `MODULE.bazel` with a comment. Bazel then supplies what pnpm hoisting hides, and the lockfile stays unchanged.
- `rules_js` links a workspace package without its peer dependencies, because the pnpm lockfile does not record them. Hoist them in `MODULE.bazel` and list them on the consumer, as `apps/web` does for React.
- Turn incremental state off in type-check targets with `args`. The rule does not declare that file when nothing is emitted, so Windows keeps it and can repeat old errors.
- Declare configuration that a tool finds by itself. Vite reads the tsconfig chain for JSX, so `apps/web` lists it for the bundle as well as the type check. The offline step checks this in the execution log.
- Never read `dist` or a host `node_modules`. Do not wrap a pnpm script in a `genrule`.
- Add each migrated workspace to `scripts/bazel/compare.mjs` for manual comparisons. Give a library a small consumer. List files that a container or worker starts directly. Add each compile and test target to `scripts/bazel/executed.mjs`, so a target that disappears fails the offline step. The API runs with production dependencies laid out as in its image.
- When a workspace starts to depend on another, update the path rules in [`scripts/ci/plan.mjs`](../../scripts/ci/plan.mjs). The `impact` job fails until they cover the new edge. See [checks selected in CI](testing.md#checks-selected-in-ci).
- Build `//apps/... //packages/...` for now. `//...` fails until every workspace package linked at the root has a Bazel package target.

To change Node.js, update `package.json` as [CONTRIBUTING](../../CONTRIBUTING.md#updating-runtime-pins) describes, then set `node_version` in `MODULE.bazel` and run `bazelisk mod deps --lockfile_mode=update`. Commit both Bazel files. Update Bazel and rule sets by hand and review their release notes. Renovate does not track them.

## Known limits

- **Windows has no sandbox, so it can pass a broken build.** We removed `@types/node` from `deps` after a successful build. Windows compiled anyway because the old link was still in the output tree. It failed only after `bazelisk clean`. Linux rejected the same change at once. A false pass also enters the local disk cache. Treat Linux CI as the authority on declared dependencies. An undeclared relative import failed on both platforms because `rules_js` copies only declared sources.
- **Only Linux proves an offline compile.** CI reruns the compiler and tests in a network namespace with only loopback through `scripts/bazel/offline.sh`. The Windows job disables Bazel downloads. A compiler process there could still open a connection.
- **Host paths leak into Windows actions.** The action environment contains the Git for Windows location. A different location changes the action key and misses the cache.
- **Windows skips option validation.** The rule compares `dist\tsconfig.tsbuildinfo` with `dist/tsconfig.tsbuildinfo` and fails. Linux CI validates the same targets. Remove the `select` when upstream handles separators. `//packages/api-client:usage` skips validation everywhere, because the rule cannot match an `outDir` inherited by a nested tsconfig. That target emits nothing.
- **Bootstrap trust.** Bazelisk downloads Bazel over HTTPS. The repository pins the version, not the Bazel binary hash. The Node.js hashes were recorded from nodejs.org on first use.
- **Reproducibility has a scope.** The disk cache lab compares seven output trees across Windows and Linux. The pnpm consumer comparison runs on one platform. Neither covers an entire OCI image. Exclude `tsconfig.tsbuildinfo` because it records compiler paths and is never imported.
- **API tests compile with the application.** Both belong to one TypeScript program, so editing a test compiles the API again. Splitting them needs a tsconfig change.
- **Vite needs a sandbox plugin.** Vite 8 resolves files in native code that follows sandbox links back to the real output tree. `apps/web/vite.bazel.mjs` maps those paths into the sandbox and changes nothing else. Release builds use this adapter too. Remove it when [the upstream issue](https://github.com/aspect-build/rules_js/issues/2888) is fixed. The optional parity check compares the bundle with pnpm byte for byte.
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
| `No driver (HTTP) has been selected` or another package reports a missing peer that is installed | The real error is hidden. Require that package directly to see it. It is often an undeclared import, see [conventions](#conventions) |
| Windows builds fail at random with a missing `tsconfig.json`, or `tar.exe` writes to an unrelated program directory | A tool that injects code into new processes can change their working directory. Font renderers such as MacType do this. Exclude `bash.exe`, `tar.exe` and `node.exe` in that tool, then retry |
| Something looks stale | Run the build with `--explain=explain.log --verbose_explanations`. Use `bazelisk clean --expunge` last, since it discards evidence |

The disk cache lives in `~/.cache/careflow-bazel` and has no size limit. Delete that directory at any time to reclaim space.

## Rollback

Restore the previous digest and matching revision through a single-record PR for the affected component. Confirm `pnpm dev:release` matches both pins. If a build regression requires reverting the workflows, keep the required gate and its focused promotion check available until a replacement has passed. Reverting an image pin does not roll back a database migration.
