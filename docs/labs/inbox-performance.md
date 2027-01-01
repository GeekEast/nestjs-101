# Clinician inbox performance

A clinician opens the active inbox and pages between the first 25 messages and the next 25. How much extra work does the same click cause when the clinic history grows tenfold?

**Finding.** In two local runs the browser still rendered 25 rows and the response grew by two bytes. The database processed the entire eligible history. Investigate the [board read](../../apps/api/src/continuity/application.ts) before changing the page size or adding list virtualization.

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

## Reference observations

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

## Limits and next experiment

This is a warm single-user test with one eligible visit, an empty reply table, no competing writers and local network paths. The narrow viewport uses desktop Chromium. Device hardware, a busy multi-clinic workload, production network tails, initial load and legacy clients remain unmeasured.

Vary reply density and eligible visits independently. Compare the unread lookup and count plans while preserving [visibility and exact counts](../decisions/0072-in-progress-work.md). Demonstrate a slowdown and recovery on the same host before proposing any timing gate. Keep the [measurement checks](../../scripts/platform/inbox-performance.test.mjs) deterministic in CI.
