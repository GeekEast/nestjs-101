import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { cohorts, measurePR, measurePush, percentiles, table } from '../ci/timings.mjs';
import { timings } from '../bazel/timing.mjs';

const at = (n) => new Date(n * 1000).toISOString();
const run = {
  head_sha: 'a',
  head_branch: 'test',
  run_attempt: 1,
  conclusion: 'success',
  created_at: at(0),
};
const step = (name, from, to, steps = []) => ({
  name,
  started_at: at(from),
  completed_at: at(to),
  conclusion: 'success',
  steps,
});

test('keep successful first attempts separate from edits and incomplete cohorts', () => {
  assert.deepEqual(cohorts([[run, run], [run], [run]]), [[run, run, run]]);
  for (const update of [
    { head_branch: 'other' },
    { head_sha: 'b' },
    { conclusion: 'cancelled' },
    { run_attempt: 2 },
    { created_at: at(300) },
  ])
    assert.equal(cohorts([[run], [{ ...run, ...update }], [run]]).length, 0);
  assert.equal(cohorts([[run], [], [run]]).length, 0);
});

test('PR wall time includes queueing, counts parallel checks once and requires real work', () => {
  const kind = step(
    'Start private preview and exercise booking, upgrade and recovery',
    20,
    120,
  );
  const jobs = [
    step('verify', 10, 140),
    step('bazel-gate', 148, 150),
    step('offline', 125, 130),
    step('cluster', 10, 122, [kind]),
    step('bazel (windows-latest)', 15, 142),
    step('bazel (ubuntu-latest)', 20, 72),
  ];
  const measured = measurePR([run, run, run], jobs);
  assert.equal(measured['PR required checks'], 150);
  assert.equal(measured['Windows job'], 127);
  assert.equal(measured['Kind rehearsal'], 100);
  assert.equal(measurePR([run], jobs.slice(0, -1)), undefined);
  kind.conclusion = 'skipped';
  assert.equal(measurePR([run], jobs), undefined);
});

test('promotion ends at the actual merge step, not the end of notification jobs', () => {
  const image = step('Build once from the reviewed commit', 10, 50);
  const merge = step('Validate and merge the exact promotion', 80, 100);
  const jobs = [
    step('web / publish', 3, 60, [image]),
    step('web / propose', 75, 105, [merge]),
    step('web / refresh', 120, 150),
  ];
  assert.deepEqual(measurePush(run, jobs, true), {
    'Image build': 40,
    'Push to promotion step': 100,
  });
  assert.equal(measurePush(run, jobs, false), undefined);
  image.conclusion = 'skipped';
  assert.equal(measurePush(run, jobs, true), undefined);
});

test('report exposes sample size and withholds a noisy tail on small samples', () => {
  assert.deepEqual(percentiles([1, 2, 3, null, NaN, -1]), { n: 3, p50: 2, p95: null });
  assert.deepEqual(percentiles(Array.from({ length: 20 }, (_, i) => 20 - i)), {
    n: 20,
    p50: 10,
    p95: 19,
  });
  assert.match(table('test', []), /No comparable/);
  const report = parse(readFileSync('.github/workflows/build-timings.yml', 'utf8'));
  assert.deepEqual(report.permissions, { contents: 'read', actions: 'read' });
  assert.deepEqual(Object.keys(report.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.equal(report.jobs.report.if, "github.ref == 'refs/heads/main'");
});

test('profile totals count overlapping repository work once and never include raw labels', () => {
  const e = (ts, dur) => ({ cat: 'Fetching repository', ts, dur, name: 'private' });
  const stats = timings([
    e(2000, 3000),
    e(0, 4000),
    e(9000, 2500),
    e(1000, 100),
    { cat: 'build phase marker', name: 'Complete build', ts: 12400 },
  ]);
  assert.deepEqual(stats, { bazelMs: 12, repositoryMs: 8, longestRepositoryMs: 4 });
});
test('an old publisher cannot improve the median reported for a new build policy', () => {
  const blocks = table('API', [
    { id: 1, policy: 'New', stats: { build: 90 } },
    { id: 2, policy: 'Earlier', stats: { build: 10 } },
  ]);
  assert.match(blocks, /New[\s\S]*build \| 1 \| 90 \| 90/);
  assert.match(blocks, /Earlier[\s\S]*build \| 1 \| 10 \| 10/);
});
