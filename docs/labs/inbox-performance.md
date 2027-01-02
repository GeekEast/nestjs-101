# Clinician inbox performance

A clinician opens the active inbox and pages between the first 25 messages and the next 25. How much extra work does the same click cause when the clinic history grows tenfold?

**Finding.** In two local runs the browser still rendered 25 rows and the response grew by two bytes. The database processed the entire eligible history. The [optimized board read](../../apps/api/src/continuity/application.ts) reduces work per item while keeping the same page size.

## Reproduce

Use a quiet machine, a clean checkout and the pinned workspace runtime. Run from the repository root. The install and browser download are one-time setup.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
docker compose up -d --wait postgres
pnpm exec tsc -b test apps/web
pnpm --filter @careflow/web build:clinician
pnpm exec node scripts/inbox-performance.mjs
```

Repeat the last command for an independent database. Rebuild after changing the API or portal. Record local changes separately because the report identifies the checked-out commit. Avoid other benchmarks, test suites and Docker builds during measurement.

The [runner](../../scripts/inbox-performance.mjs) prints p95 and saves a timestamped JSON report in the ignored `.local/bench/` directory after all checks and cleanup succeed. Each report contains runtime versions, the workload, sample counts, p50, p95, decoded body lengths, row counts and a reduced plan tree. Keep raw SQL, bind values, cookies, browser traces and page contents out of shared evidence.

## Workload and clocks

- The [isolated fixture](../../test/support.ts) creates a separate database on local Compose PostgreSQL, migrates it and drops it on teardown. The [clinic harness](../../test/clinic.ts) completes one synthetic consultation. Seed 1,000 open unread messages on it, grow to 10,000 and run `ANALYZE` at each size. Fixed-width titles, stable IDs and three microsecond timestamps make tied cursor boundaries reproducible.
- Use the same North clinician, active filter and 25-row limit throughout. Compare ordered titles with a separate ordered query over the single eligible visit. Require exact counts, a next cursor, stable response length and matching rows on both pages. The [authorization and cursor tests](../../test/continuity.test.ts) cover mixed actors and filters separately.
- **SQL** measures the TypeORM round trip including planning, execution, transfer and decoding. A single authenticated request supplies the real board statement and parameters. Replay it directly and check 26 rows including the lookahead. Separately inspect one `EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, FORMAT JSON)` per page. The report omits expressions and parameters.
- **HTTP** measures from a local fetch through receipt of the decoded response body, before client JSON parsing. It includes session authorization, the board, visits, staff and serialization for `POST /continuity/board/search`. Bytes exclude headers and compression.
- **Browser** uses [Playwright and the built clinician bundle](../../apps/web/test/inbox-lab.mjs) through a loopback Vite proxy to that API. Time from the click to two animation frames after the busy state clears and the expected first title appears. Validate the full ordered list and exactly one matching search. Page 1 measures Previous from page 2. Page 2 measures Next from page 1. The report also measures time from Resource Timing response end to that same frame. This includes frame scheduling and gives a paint opportunity. It cannot measure actual screen presentation or pure React CPU time.
- Each clock runs sequentially with four discarded warm-ups and 40 measured samples per size and direction. Browser timings pair Next and Previous in the same context. Use [nearest ranks](../../scripts/ci/timings.mjs) 20 and 38. The clocks overlap and use separate trials. Do not sum or subtract their percentiles.

## EF-07A reference observations

Application [6a28a41](https://github.com/GeekEast/nestjs-101/commit/6a28a4196d9b59f332e76bb4ab962c7defe12dd2), Windows x64 on Ryzen 7 7800X3D, local Compose PostgreSQL 16.16, Node 24.24.0 and headless Chromium 161.0.8219.4. Each timing cell shows **p50 / p95 in milliseconds**. The two runs used fresh databases on the same host.

| Run | Items | Page | SQL | HTTP | Body bytes | 1440 × 900 | 390 × 844 | DOM rows |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1,000 | 1 | 8.0 / 8.5 | 11.0 / 11.6 | 8,750 | 48.0 / 49.2 | 48.3 / 49.7 | 25 |
| 1 | 1,000 | 2 | 8.0 / 8.4 | 10.9 / 11.6 | 8,750 | 47.9 / 48.8 | 48.3 / 49.4 | 25 |
| 1 | 10,000 | 1 | 37.2 / 41.1 | 41.8 / 47.6 | 8,752 | 65.0 / 80.8 | 65.1 / 81.1 | 25 |
| 1 | 10,000 | 2 | 36.8 / 38.9 | 41.0 / 43.3 | 8,752 | 65.0 / 80.9 | 64.9 / 66.1 | 25 |
| 2 | 1,000 | 1 | 8.2 / 9.0 | 11.4 / 13.0 | 8,750 | 48.2 / 49.0 | 48.1 / 49.2 | 25 |
| 2 | 1,000 | 2 | 8.0 / 8.7 | 11.0 / 11.5 | 8,750 | 48.4 / 49.6 | 48.4 / 49.5 | 25 |
| 2 | 10,000 | 1 | 37.6 / 45.9 | 40.1 / 42.0 | 8,752 | 65.0 / 81.0 | 65.0 / 80.5 | 25 |
| 2 | 10,000 | 2 | 37.3 / 40.9 | 40.3 / 42.4 | 8,752 | 65.0 / 81.1 | 65.1 / 81.7 | 25 |

The two plans at each size had the same broad shape across runs. Both visited all items twice. Exact counts consumed the full scoped and matching sets. The cursor removed 25 candidates from the second page before the top-N sort. The unread subplan ran once per eligible item **inside one SQL statement**.

| Items | Sequential scans of care_items | care_entries loops | Top-N output | Root shared hits | Shared reads | Temp blocks read / written |
|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 2 × 1,000 | 1,000 | 26 | 41 | 0 | 0 / 0 |
| 10,000 | 2 × 10,000 | 10,000 | 26 | 335 | 0 | 0 / 0 |

The browser's response-end to frame p95 ranged from 34.3 to 35.6 ms at 1,000 and 23.1 to 33.6 ms at 10,000. Frame alignment affects this interval. The samples show no corresponding growth in the work after the response.

## Optimization and recovery

Run `pnpm exec node scripts/inbox-performance.mjs --drill` after the build steps above. Use the same checkout and runner for comparisons. The [workflow](../../.github/workflows/inbox-performance.yml) does this in a fresh runner with Compose, a built clinician portal and a disposable database. The Ubuntu runner uses its sandboxed system Chrome. Set `INBOX_BROWSER=chrome` to use that channel locally. Compare browser versions in the report before comparing timings. It needs no cluster access. Inspect **Inbox performance** on the run or download the `inbox-performance` JSON artifact within 30 days. On a PR, the checkout revision is GitHub's test merge commit.

### B. Query work

[BoardHandler](../../apps/api/src/continuity/application.ts) computes three exact counts in a single aggregate over narrow authorized rows. Display joins hydrate the page and independently authorized focus. Name filtering remains available during search. An unseen item is unread and a current receipt is read. A lagging receipt still checks the latest entry because offering, accepting or revoking cover advances the item without posting a message. See the [cover and cursor tests](../../test/continuity.test.ts).

The following paired local measurements used the same expanded harness on the [#318 application](https://github.com/GeekEast/nestjs-101/commit/e36514afc0a71507dc21db8fde4e71432f50be57) and the optimized application. Each cell is **before → after**, p95 milliseconds. Compare against the baseline distribution above before drawing conclusions from any one run.

| Items | Page | SQL | HTTP | 1440 px | 390 px | Body bytes | Rows |
|---|---|---:|---:|---:|---:|---:|---:|
| 1,000 | First | 8.9 → 8.7 | 12.6 → 10.4 | 49.8 → 49.5 | 49.6 → 49.1 | 8,750 | 25 |
| 1,000 | Next | 8.9 → 7.0 | 11.5 → 10.1 | 49.2 → 49.6 | 49.5 → 49.8 | 8,750 | 25 |
| 10,000 | First | 40.0 → 27.3 | 45.2 → 27.1 | 81.0 → 65.8 | 80.9 → 65.5 | 8,752 | 25 |
| 10,000 | Next | 41.8 → 24.1 | 43.0 → 28.9 | 81.0 → 66.1 | 81.2 → 65.5 | 8,752 | 25 |

The empty-thread plan now performs zero entry lookups at both sizes. The additional mixed workload redistributes 10,000 items across ten completed visits with three entries per item and a fourth, routing-only revision. Receipts rotate through revisions 1, 3 and 4. Require exactly 3,333 unread items. Entry index loops fell from 10,000 to 6,667. First-page SQL p95 went from 53.5 to 43.0 ms and HTTP from 56.3 to 44.7 ms.

### C. Concurrent reads

Closed-loop readers share the synthetic session and alternate the two cursor positions. Each reader completes four warm-ups and 40 measured requests. Each HTTP timer includes body receipt. Throughput also includes content validation. Any timeout, bad status or incorrect page invalidates the run. Readers represent simultaneous requests, not distinct logged-in clinicians or sustainable capacity.

| Items | Readers | HTTP p95 ms | Validated requests/s |
|---|---:|---:|---:|
| 1,000 | 1 | 12.8 → 10.4 | 88 → 104 |
| 1,000 | 4 | 16.8 → 11.8 | 293 → 387 |
| 1,000 | 8 | 26.9 → 20.1 | 397 → 512 |
| 10,000 | 1 | 44.3 → 32.1 | 25 → 37 |
| 10,000 | 4 | 46.7 → 33.5 | 94 → 141 |
| 10,000 | 8 | 90.7 → 65.7 | 114 → 166 |

### D. Browser behavior

Playwright installs [web-vitals](https://github.com/GoogleChrome/web-vitals) in the test page only. Capture one navigation per width and size, including the time to the first populated list. Record the latest reported largest contentful paint (LCP), interaction to next paint (INP) and cumulative layout shift (CLS) after the page turns. The click-to-list clock separately waits for the new data. An early interaction paint alone can miss a slow read.

At 10,000 items the wide and narrow CLS observations fell from 0.078 and 0.192 to zero. Opening padding prevents margin collapse and the footer waits until the inbox leaves its initial loading state. The measured wide and narrow INP values were both 16 ms after the change, LCP was 80 and 68 ms, and the first lists appeared after 112 and 99 ms. These single synthetic sessions cannot establish population percentiles or field Core Web Vitals.

### E. Regression and recovery

The drill adds a 150 ms PostgreSQL wait to a separate replay of the 10,000-item SQL read. It validates the result during the slowdown and reruns the unmodified statement afterward. Local p95 moved from 27.3 ms to 178.2 ms and recovered to 24.0 ms. The injected delay never enters application traffic or the reference measurements.

The [advisory limits](../../scripts/ci/inbox-report.mjs) allow headroom for shared runners. Report SQL above 100 ms, HTTP above 150 ms, load p95 above 500 ms, page turns above 350 ms, first list above 1,500 ms and bodies above 12,000 bytes. Flag repeated per-item entry scans on unseen threads. Browser warning levels are LCP 2,500 ms, INP 200 ms and CLS 0.1. A missing clock, lost page or invalid count fails collection. An inconclusive drill or exceeded limit emits a warning. The [tests](../../scripts/platform/inbox-performance.test.mjs) cover both outcomes.

Compare the affected page, plan loops and same-platform runs before changing a limit. Rerun a slow result on an idle host. Compare normal, delayed and recovered phases separately. If warnings persist, inspect the responsible read or layout and rerun the same fixture. Do not increase a limit to clear a single warning.

## Limits and next experiment

The original baseline uses one eligible visit and an empty reply table. All runs use warm reads, one identity, no competing writers and local network paths. The narrow viewport uses desktop Chromium. Device hardware, a busy multi-clinic workload, production network tails, cold caches and legacy clients remain unmeasured.

Exact visibility and counts still scale with the eligible history. Vary clinic size, selectivity, receipt distribution and concurrent writes before considering a maintained read model. Preserve [visibility and exact counts](../decisions/0072-in-progress-work.md).
## P2.2 message receipts

The [latest entry projection](../../apps/api/src/continuity/last-entry-schema.ts) advances on message insertion and can be rebuilt from history. Cover changes can increase the item revision alone. Preserve the fallback for items with no entries and keep authorization ahead of all counts.

A local Windows run of the P2.2 changes over `d30c641` repeated the drill without the portal regression suite running. The 10,000-item mixed case still returned 3,333 unread items, with zero entry loops, SQL p95 of 36.4 ms and HTTP p95 of 37.4 ms. The separate first-page SQL drill measured 28.3 ms, 180.7 ms with the delay and 25.3 ms after recovery. Compare plans before timing different runs. The write cost and full scan of visible items still matter. Keep E06 open.
