# Learn Bazel with real CareFlow packages

You change a comment in the wire contract. Which work must run again, and how do you prove that the rest can be reused? This lab answers that with `//packages/contracts:contracts`, then adds `//packages/api-client`, which has an npm dependency and tests, `//apps/api`, which consumes the contract, `//packages/ui`, which has React components, a stylesheet and Storybook, and `//apps/web`, which bundles all of them for the browser. Complete the [setup](../engineering/bazel.md#setup) first. Run commands from the repository root in PowerShell or a Linux shell.

## Words you need

A **package** is a directory with a `BUILD.bazel` file. A **target** is something declared in it. A **label** names a target, such as `//packages/contracts:contracts`. An **action** is one command with declared **inputs** and **outputs**. Rules turn targets into actions.

```mermaid
flowchart LR
  L[Loading reads BUILD files] --> A[Analysis turns targets into actions]
  A --> E[Execution runs or reuses actions]
  E --> LC[Local action cache]
  E --> DC[Disk cache]
  R[Repository cache holds downloads] --> L
```

## Concepts in CareFlow

| Concept | Problem it solves | In CareFlow | Without it | Cost, failure mode and when to avoid it |
|---|---|---|---|---|
| Packages, targets and labels | Naming buildable things precisely | `packages/contracts/BUILD.bazel` declares `contracts` | Scripts refer to directories and guess their contents | One more file per package. Avoid splitting a package into tiny targets before a consumer needs it |
| Inputs and outputs | Knowing when a result is still valid | `srcs`, the tsconfig chain and `@types/node` go in. JavaScript, declarations and maps come out | A tool compares timestamps or rebuilds everything | Options that change outputs are mirrored from `tsconfig.json`. A mismatch fails validation on Linux |
| Actions | Separating work so each piece can be reused | `TsProject` compiles. `CopyFile` places a source in the output tree | One opaque script always runs in full | A `genrule` around `pnpm build` is one large action. Avoid it |
| Providers | Passing typed facts between rules | `ts_project` returns `JsInfo`, which a later API target will consume | Rules search directories for each other's files | Custom providers need maintenance. Use the ones from the rule sets |
| Toolchains | Choosing the compiler and runtime for the platform | Bazel downloads the pinned Node.js. TypeScript comes from the pnpm lockfile | The globally installed Node.js decides the result | Larger first download and a second Node.js pin to keep equal |
| Bzlmod | Resolving versions of rule sets | `MODULE.bazel` declares them and the lockfile records the result | Copied download snippets with hidden order effects | Lockfile conflicts. Regenerate the file instead of merging by hand |
| Dependency graph | Answering what a change affects | `deps` and `rdeps` queries | Hand-written path filters | Only as accurate as the declarations. Unmigrated packages are invisible |
| Sandboxing | Catching undeclared inputs | Linux runs actions in a sandbox. Windows has none | A leftover file hides a missing dependency. Exercise 1 reproduces it | Extra file work per action. Never treat a Windows pass as proof |
| Hermeticity | Making the declared inputs the whole story | Pinned tools, no `dist`, and Linux compiles and tests with no network interface except loopback | Results depend on the machine | Partial here. See the [known limits](../engineering/bazel.md#known-limits) |
| Reproducibility | Getting identical bytes from identical inputs | CI checks that Bazel matches pnpm on each platform. Matching Windows and Linux hashes were compared once by hand | Caches and digests churn | Different from hermeticity. A hermetic action can still write a timestamp |
| Action cache | Skipping work whose key is unchanged | The local cache remembers the last run. The disk cache keeps earlier ones | Switching back to an old branch recompiles | Disk use grows. An undeclared input gives a wrong hit |
| Incremental builds | Running only invalidated actions | A contract edit runs two actions | Clean builds after every doubt | Small projects gain little. `tsc -b` is faster here today |

## Experiments

Predict the result before each run. Look at the `processes` line. `local` and `processwrapper-sandbox` mean an action ran. `internal` is bookkeeping such as symlinks.

### 1. Read the graph

```sh
bazelisk query "kind('source file', deps(//packages/contracts:contracts)) intersect //packages/...:*"
bazelisk query "rdeps(//packages/..., //packages/contracts:src/index.ts)"
bazelisk cquery //packages/contracts:contracts --output=files
bazelisk aquery "mnemonic('TsProject', //packages/contracts:contracts)"
```

`query` reads the declared graph before configuration. Expect the source file and `tsconfig.json`. `cquery` works after configuration, so it knows the platform and output paths. `aquery` prints the exact compiler command, inputs and environment. Use `query` for impact, `cquery` when a `select` matters and `aquery` when a cache key surprises you.

### 2. Change nothing

Build twice. The second run reports only `internal` processes. Analysis reuse shows as `0 packages loaded, 0 targets configured`.

### 3. Change a comment, then undo it

Add a comment to `packages/contracts/src/index.ts` and build. Expect two executed actions, the copy and the compile. Undo it and build. Expect `2 disk cache hit`. The local action cache remembers only the latest run of each action. The disk cache still has the older result.

### 4. Change something unrelated

Edit `apps/web/src/main.tsx` and build the contract. Nothing executes, because that file is not in the graph. This shows isolation for one target. It says nothing yet about whether Web itself needs building, since Web has no Bazel target.

### 5. Hide an input

Create `packages/contracts/src/extra.ts`, import it from `index.ts` and replace the glob with `srcs = ["src/index.ts"]`. Expect `TS2307: Cannot find module './extra'` even though the file exists. Restore all three edits.

### 6. Change the tools

Add `"removeComments": true` to `tsconfig.base.json` and build. The compile runs because the base file is a declared input. Restore it. Then set `typescript.deps(version = "5.9.2")` in `MODULE.bazel` and build. Bazel fetches that compiler and compiles again. Restore `MODULE.bazel` and its lockfile.

### 7. Separate the caches

```sh
bazelisk clean
bazelisk build //packages/contracts:contracts
bazelisk clean
bazelisk build --nofetch --disk_cache= //packages/contracts:contracts
```

The first build restores seven actions from the disk cache. The second executes seven, using packages already downloaded. This shows only that Bazel fetches nothing more. `--nofetch` and proxy variables do not stop a compiler from opening its own connection.

On Linux, block networking in the kernel instead. The script needs the pinned Node.js on `PATH`. It refuses to run if any interface except loopback exists. It then names every expected compile or test that did not run or came from a cache.

```sh
bazelisk shutdown
sudo unshare --net -- bash -c 'ip link set lo up && exec sudo -u "$0" env "HOME=$1" "PATH=$2" bash scripts/bazel/offline.sh' "$USER" "$HOME" "$PATH"
```

Shut Bazel down first. A server started earlier would keep its old network access. Windows has no equivalent check here.

### 8. Compare with pnpm

```sh
bazelisk build //apps/... //packages/...
pnpm --filter @careflow/contracts --filter @careflow/api-client --filter @careflow/ui --filter @careflow/api --filter @careflow/web build
pnpm exec node scripts/bazel/compare.mjs
```

Build all five workspaces both ways first. Expect matching file counts and a passing consumer for each library. The script compares both file lists and every byte, ignoring only `tsconfig.tsbuildinfo`. It checks the entry points in `package.json` and the files that the API containers start. For a library it installs the Bazel output in a temporary directory outside the repository, type-checks an import by package name and loads it. The UI consumer installs the `pkg` directory, renders a button with React, bundles it with Vite and Tailwind, and loads it through the Vite development server. The comparison ignores a Storybook gallery left in `packages/ui/dist/storybook`. For the API it deploys production dependencies as the image does, swaps in the Bazel output and exports the OpenAPI contract. For Web it checks that the page links to publishable hashed assets. Add an empty `extra.js` to `.bazel/bin/packages/contracts/dist/src` and run it again. Expect `only in Bazel src/extra.js`.

### 9. Rerun only the affected tests

Run `bazelisk test //packages/...` twice. The second run reports both client tests as `(cached)`. Then try each edit and undo it before the next one.

| Edit | Predict what runs |
|---|---|
| Comment in `packages/contracts/src/index.ts` | The contract compiles. The client does not compile and its tests stay cached |
| Comment in `packages/api-client/src/index.ts` | The client compiles, its usage fixture is type-checked and the browser test runs |
| Comment in `packages/api-client/test/browser.test.mjs` | Only the browser test runs |
| Comment in `packages/api-client/test/usage.ts` | Only the type-check runs |
| `description` in `packages/api-client/package.json` | The client compiles again. The compiler reads this file to choose the module format, so any edit counts |

The two packages do not depend on each other, and the graph shows it. An empty result here is the evidence.

```sh
bazelisk query "somepath(//packages/api-client:api-client, //packages/contracts:contracts)"
```

A cached pass is safe only when every input is declared. Change `same-origin` to `include` in the client source. Expect the browser test to run and fail.

### 10. Follow a change into a consumer

The API depends on the contract, so the graph now has a path to follow.

```sh
bazelisk query "somepath(//apps/api:api, //packages/contracts:contracts)"
bazelisk query "kind(js_test, rdeps(//apps/... + //packages/..., //packages/contracts:contracts))"
```

Predict which of the API compile and the API tests run after each edit. Undo each one before the next.

| Edit in `packages/contracts/src/index.ts` | API compile | API tests |
|---|---|---|
| Add a comment at the end of the `kinds` line | Reused. The declarations did not change | Run. The JavaScript changed |
| Add `export type Probe = 1;` | Runs. The declarations changed | Reused. The compiled JavaScript did not change |

This is why one coarse action would be worse. The compile reads declarations and the tests read JavaScript, so each reacts to its own inputs.

Now set `emitDecoratorMetadata` to `false` in `tsconfig.base.json` and run the API tests. The code still compiles. `openapi_test` and `http_test` fail, because NestJS reads constructor and DTO types from that metadata. Restore the file.

### 11. Find an undeclared dependency

Remove `"//:node_modules/rxjs"` from `apps/api/BUILD.bazel` and run `http_test`. NestJS reports that no HTTP driver is installed, which is misleading. `@nestjs/platform-express` is present but imports `rxjs` without declaring it. pnpm hides this by hoisting packages into a shared directory. On Windows run `bazelisk clean` first and add `--disk_cache=`, since a leftover link can hide the failure.

### 12. Keep tools out of a library's graph

`packages/ui` declares both component libraries and Storybook in one manifest. An upgrade to Storybook should not rebuild the components. Ask the graph before trusting that.

```sh
bazelisk query "somepath(//packages/ui:ui, //packages/ui:node_modules/@storybook/react-vite)"
bazelisk query "somepath(//packages/ui:stories, //packages/ui:node_modules/@storybook/react-vite)"
```

The first prints nothing. The second prints a path. Then edit a story and build. Only `//packages/ui:stories` runs. Edit a component and both run. Edit `src/theme.css` and no compiler runs, because the compiler never reads it. The file still changes `//packages/ui:pkg`, which is what Web will consume.

A component can render and still look wrong. Remove `"src/*.tsx"` from the `pkg` glob, build it and run the comparison. The button renders, but the check reports `Missing styles bg-primary`. The theme turns off automatic detection and scans those files, so they are inputs of the consumer's build even though no code imports them.

Restore it and remove `"src/*.ts"` instead. Production bundling passes, because it follows `default` to `dist`. The development check fails to resolve the package, because `development` points to `src/index.ts`. Test each condition in `exports` that a real consumer uses.

Now replace the component dependency list with `[":node_modules"]` and run the first query again. Explain what the shorter build file costs.

### 13. Decide whether Web needs a new bundle

Type checking and bundling are separate targets in `apps/web`. Predict which one runs after each edit.

| Edit | Type check | Bundle |
|---|---|---|
| `apps/web/src/style.css` | Reused | Runs |
| `"jsx": "react"` with `"jsxFactory": "React.createElement"` in `apps/web/tsconfig.json` | Runs | Runs. Vite reads the JSX settings |
| `export type Probe = 1;` in `packages/api-client/src/schema.ts` | Runs | Reused. The client JavaScript did not change |
| A comment in `packages/ui/src/display.tsx` | Runs | Runs. Web links the whole package directory |
| `export type Probe = 1;` in `packages/contracts/src/index.ts` | Reused | Reused. Only the API compiles again |

The last row is the first evidence that a backend change leaves the Web bundle alone. File names contain content hashes, so an identical file list with identical bytes means the same release content. It does not yet decide a deployment. Compare this with the distinction in [ADR 0025](../decisions/0025-bazel-foundation.md).

On Linux exclude `src/visits/intake.tsx` from the `web` sources and build. The bundle fails although the file exists in the output tree outside the sandbox. Then use `vite.config.mjs` instead of `vite.bazel.mjs` and read the error. The entry path has left the sandbox.

## Compare disk cache restores

Run `node scripts/bazel/compare-cache.mjs` at a trusted, committed revision using Git, tar, Node and Bazelisk. The [comparison](../../scripts/bazel/compare-cache.mjs) extracts HEAD to a temporary directory, prefetches the four build targets and uses a fresh output base and disk cache. It leaves the working copy and the usual action cache alone. The first fetch can reuse the CI download cache. Allow several minutes and several GB of temporary space.

The seed populates the cache. Three rounds alternate which mode runs first. Each mode first cleans the temporary outputs, then builds all four targets twice and requests Patient alone. The last two calls reuse the output tree. Compare medians for each phase. Timings include the Bazel client, server work, profile and execution log generation. They exclude cleanup, hashing, initial fetching and image assembly.

Look for seven compiler hits on the clean restores and no compiler executions on unchanged requests. Compare the number of extracted npm files written to disk. Bazel can leave empty package directories behind. The profile reports the longest npm extraction on the critical path when present. This includes restoring already cached results. The script checks relative paths and bytes in all seven first-party output directories, excluding compiler state. Compare the seed hashes between platforms as well. Keep raw logs private. A missed cache or different output fails the run. Wall-clock noise alone never fails CI.

The separate edit probe changes one entry point, reverts it, changes the shared stylesheet and reverts it. Only Patient should rebuild for the entry edit. All three portals should rebuild for the stylesheet. Both reversions must recover the exact seed bytes from cache. Keep these samples out of the three-round medians.

### EF-06B and C measurements

Measured on [the same source revision](https://github.com/GeekEast/nestjs-101/commit/fc6a1d29ce33cfb2a20fbe87d621f8e8436c5767) on one workstation. Windows ran natively. Linux amd64 ran in Docker Desktop with its own filesystem. Both used four jobs, prefetched dependencies, a private disk cache, execution logging and the same four targets. Each cell is the median of three trials in seconds. The warm and Patient requests follow a clean restore in the same mode.

| Request | Windows all | Windows on demand | Linux all | Linux on demand |
|---|---:|---:|---:|---:|
| Restore after cleaning outputs | 108.948 | 11.383 | 8.365 | 3.684 |
| Repeat unchanged | 7.722 | 2.965 | 1.507 | 1.132 |
| Request Patient alone, unchanged | 3.897 | 2.033 | 1.029 | 0.771 |

The seven compiler results hit the cache under both settings. Full restore wrote the contents of 568 cached npm packages on Windows and 572 on Linux. The [new setting](../../.bazelrc) deferred those contents on complete hits. Both platforms produced matching paths and bytes for 631 files across the API, three portals and three libraries. Windows full restores ranged from 94.446 to 129.118 seconds and on-demand restores from 8.177 to 19.339 seconds. These measurements cover this local workload only. Hosted Windows CI already skips the action cache.

The longest npm extraction on the Windows critical path took 36 to 53 seconds in full mode and less than one second in each on-demand run. The empty action cache seed took 113.535 seconds on Windows and 79.966 seconds on Linux. Each seed ran once with downloads already available. A new dependency still has to be fetched and extracted.

The first edit may need deferred inputs. In a separate single Windows probe the Patient edit took 19.593 seconds after a full restore and 29.852 seconds after an on-demand restore. Including the preceding restore, total build time fell from 144.239 to 49.851 seconds. The equivalent Linux totals were 36.978 and 19.973 seconds. Treat these as examples of the trade-off. A clean cache hit alone overstates the saving for an edit session.

Both platforms passed the entry and shared edit checks. A separate Linux comparison of the API, combined Web and three portal release layers found five byte-identical tar files with their expected entry points. The [release workflow](../engineering/bazel.md#build-release-images) still owns image assembly.

## Measured results

Single runs on one Windows 11 workstation with Bazel 9.4.0, recorded on 2026-12-24. Treat differences under a few hundred milliseconds as noise. The disk cache started empty.

| Change | Time | Executed | Reused |
|---|---|---|---|
| Clean outputs, tools already downloaded | 2.5 s | 7 | None |
| Nothing | 0.4 s | 0 | Everything |
| Contract comment | 1.1 s | 2 | Tools and type packages |
| Contract type | 1.2 s | 2 | Tools and type packages |
| Undo a contract edit | 0.3 s | 0 | 2 from the disk cache |
| Web source | 0.3 s | 0 | Everything |
| `removeComments` in the base tsconfig | 1.2 s | 2 | Source copy and packages |
| TypeScript 5.9.2 | 1.6 s | 2 | 3 from the local action cache |
| Node.js 24.22.1 | 1.6 s | 1 | 6 from the local action cache |
| Clean outputs, warm disk cache | 1.6 s | 0 | 7 from the disk cache |
| Clean outputs, no disk cache, Bazel downloads disabled | 2.0 s | 7 | Downloads only |
| After `clean --expunge`, no disk cache | 7.9 s | 7 | Downloads only |

| Both packages and tests | Time | Executed |
|---|---|---|
| Clean outputs, empty disk cache | 5.1 s | Both compiles, the usage check and 2 tests |
| Nothing | 0.5 s | Nothing |
| Client source comment | 2.3 s | Client compile, usage check and browser test |
| Contract comment | 1.7 s | Contract compile |
| Browser test comment | 1.2 s | Browser test |
| Usage fixture comment | 1.7 s | Usage check |
| Undo any of these | 0.4 to 0.7 s | Nothing. Results come from the disk cache |

| With the API, 9 tests | Time | Executed |
|---|---|---|
| Clean outputs, empty disk cache | 36 s | All compiles and tests. Most of the time extracts and links npm packages |
| Nothing | 1.5 s | Nothing |
| API source comment | 5.7 s | API compile and 7 API tests |
| Contract JavaScript only | 4.2 s | Contract compile and 7 API tests |
| Contract declarations only | 4.1 s | Contract and API compiles |
| `openapi.json` | 2.6 s | `openapi_test` |
| Undo any of these | 1.2 to 2.4 s | Nothing. Results come from the disk cache |

| With the UI, 10 tests | Time | Executed |
|---|---|---|
| Clean outputs, empty disk cache | 48 s | All compiles and tests, including Storybook packages |
| Nothing | 2.3 s | Nothing |
| Component source | 3.5 s | UI compile and story check |
| Story only | 2.9 s | Story check |
| Stylesheet | 1.7 s | No compiler |
| API source | 6.0 s | API compile and 7 API tests. No UI work |

| With Web, 12 tests | Time | Executed |
|---|---|---|
| Clean outputs, empty disk cache | 72 s | All compiles, the bundle and all tests |
| Web component | 6.1 s | Web type check and bundle |
| Web stylesheet | 3.7 s | Web bundle |
| UI component | 6.8 s | UI compile, story check, Web type check and bundle |
| Client types only | 5.9 s | Client compile, usage check and Web type check. No bundle |
| Contract types only | 7.5 s | Contract and API compiles. No Web work |

The tool rows in the first table had their downloads cached from an earlier run. The first Linux build in a container, including every download, took 41 s.

| Existing pnpm build | Time | Projects compiled |
|---|---|---|
| Contracts, clean | 0.4 s | 1 |
| All six projects, clean | 3.6 to 4.4 s | 6 |
| All, unchanged | 0.1 s | 0 |
| All, contract comment | 0.5 s | Contracts only |
| All, contract type | 2.2 s | Contracts, API and integration tests |
| All, Web comment | 0.7 s | Web only |

`tsc -b` already avoids recompiling consumers when declarations stay the same. Bazel loses on speed at this size. What it adds is a queryable graph, results shared between branches and worktrees, and detection of undeclared inputs.

## Exercises

1. Run `bazelisk cquery "deps(//packages/contracts:contracts)" --output=label_kind` and find the target that supplies `@types/node`. Remove it from `deps` and build with `--disk_cache=`. Linux fails with `TS2688`, because `tsconfig.base.json` asks for the `node` types. Windows passes until you run `bazelisk clean`. Explain what the sandbox changed.
2. On Linux change `source_map` to `False`. Expect the options validator to fail before you can ship a missing source map. Explain why Windows does not catch it.
3. Build in one worktree, then in a second one at the same commit. Expect disk cache hits. Explain which cache made that possible and why the local action cache could not.
4. Write down what evidence you would need, beyond a cache hit, before leaving a deployed API image unchanged. Compare your answer with the release boundaries in [ADR 0015](../decisions/0015-web-delivery.md).
