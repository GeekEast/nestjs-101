import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { assess, render } from '../ci/inbox-report.mjs';
import { checkBoard, loadPages, measure, planShape } from '../inbox-performance.mjs';

test('four warm-ups stay out of both nearest-rank distributions', async () => {
  let i = -4;
  const timings = await measure(async () => {
    const n = ++i;
    return { next: n > 0 ? n : 9999, previous: n > 0 ? 41 - n : 9999 };
  });
  assert.equal(i, 40);
  assert.deepEqual(timings.next, { n: 40, p50: 20, p95: 38 });
  assert.deepEqual(timings.previous, timings.next);
});

test('missing or invalid timings cannot produce a faster baseline', async () => {
  let i = 0;
  await assert.rejects(measure(async () => (++i === 9 ? {} : { sql: 42 })));
  for (const ms of [-1, NaN, Infinity, null]) {
    await assert.rejects(
      measure(async () => ({ api: ms })),
      /Invalid duration/,
    );
  }
});

test('a stale page, truncated response or wrong exact counts invalidate the sample', () => {
  const titles = Array.from({ length: 25 }, (_, index) => 'Synthetic ' + index);
  const items = titles.map((title) => ({ title }));
  const board = { total: 1000, unread: 1000, overdue: 0, items };
  checkBoard(board, 1000, titles);
  for (const patch of [
    { items: items.slice(0, 24) },
    { items: items.toReversed() },
    { items: items.map(() => items[0]) },
    { total: 25 },
    { unread: 0 },
    { overdue: 1 },
  ]) {
    assert.throws(() => checkBoard({ ...board, ...patch }, 1000, titles));
  }
});

test('plan export retains nested work counters and drops raw expressions at every depth', () => {
  const plan = planShape({
    'Node Type': 'Limit',
    'Actual Rows': 26,
    'Shared Hit Blocks': 42,
    Filter: 'private predicate',
    Plans: [
      {
        'Node Type': 'Seq Scan',
        'Relation Name': 'care_items',
        'Actual Rows': 1000,
        'Actual Loops': 2,
        'Index Cond': 'private condition',
        Output: ['private output'],
      },
    ],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(plan)), {
    type: 'Limit',
    rows: 26,
    hits: 42,
    children: [{ type: 'Seq Scan', relation: 'care_items', rows: 1000, loops: 2 }],
  });
});

test('each reader alternates pages and any failure invalidates the entire load', async () => {
  const calls = [0, 0];
  const result = await loadPages(
    4,
    calls.map((_, page) => async () => {
      calls[page]++;
      return page ? 12 : 4;
    }),
  );
  assert.deepEqual(calls, [88, 88]);
  assert.deepEqual(result.apiMs, { n: 160, p50: 4, p95: 12 });
  assert.ok(result.requestsPerSecond > 0);
  let n = 0;
  await assert.rejects(
    loadPages(4, [
      async () => {
        if (++n === 40) throw Error('Stale page');
        return 5;
      },
    ]),
    /Stale page/,
  );
});

function evidence() {
  const page = () => ({
    postgresMs: { p95: 34 },
    apiMs: { p95: 37 },
    plan: {},
    bodyBytes: 8752,
  });
  return {
    revision: 'a'.repeat(40),
    samples: 40,
    threaded: page(),
    drill: [34, 185, 36].map((p95) => ({ p95 })),
    workloads: [1000, 10000].map((total) => ({
      total,
      first: page(),
      next: page(),
      load: [1, 4, 8].map((readers) => ({
        readers,
        apiMs: { n: readers * 40, p95: 70 },
        requestsPerSecond: 120,
      })),
      browser: [1440, 390].map((width) => ({
        viewport: { width },
        rows: 25,
        firstListMs: 102,
        nextMs: { p95: 81 },
        previousMs: { p95: 82 },
        vitals: { LCP: 92, INP: 16, CLS: 0 },
      })),
    })),
  };
}

test('report the delayed replay separately from the real workload and check recovery', () => {
  const run = evidence();
  const assessment = assess(run);
  assert.deepEqual(assessment.warnings, []);
  assert.deepEqual(assessment.rehearsal, ['normal', 'slow', 'normal']);
  const summary = render({ ...run, assessment });
  assert.match(summary, /185.0 slow → 36.0 normal/);
  assert.match(summary, /10000 with replies/);
  run.drill[2].p95 = 130;
  assert.match(assess(run).warnings[0], /inconclusive/);
  run.drill[2].p95 = 33;
  assert.deepEqual(assess(run).warnings, []);
});

test('warn on plan, SQL, payload, HTTP, load and layout regressions without hiding bad evidence', () => {
  const run = evidence();
  const large = run.workloads[1];
  large.next.plan.children = [{ relation: 'care_entries', loops: 10000 }];
  large.first.postgresMs.p95 = 125;
  large.first.bodyBytes = 16000;
  run.threaded.apiMs.p95 = 180;
  large.load[2].apiMs.p95 = 550;
  large.browser[1].vitals.CLS = 0.18;
  const warnings = assess(run).warnings;
  for (const metric of [
    'revisits entries',
    'sql exceeded',
    'body exceeded',
    'http exceeded',
    'concurrent exceeded',
    'CLS exceeded',
  ])
    assert(
      warnings.some((w) => w.includes(metric)),
      metric,
    );
  large.browser[1].vitals.INP = null;
  assert.throws(() => assess(run), /Incomplete/);
  assert.throws(() => assess({ ...run, workloads: [large] }));
});

test('inbox CI runs the isolated drill with read access and publishes only lab JSON', () => {
  const workflow = parse(readFileSync('.github/workflows/inbox-performance.yml', 'utf8'));
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.deepEqual(workflow.on.push.paths, workflow.on.pull_request.paths);
  assert.deepEqual(workflow.on.push.branches, ['main']);
  const steps = workflow.jobs['inbox-performance'].steps;
  assert.ok(
    steps.some((s) => s.run?.includes('pnpm exec node scripts/inbox-performance.mjs --drill')),
  );
  const upload = steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
  assert.equal(upload.with.path, '${{ runner.temp }}/inbox-performance.json');
  assert.equal(steps.at(-1).if, 'always()');
});
