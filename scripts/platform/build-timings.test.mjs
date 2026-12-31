import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { cohorts, measurePR, releaseReport, percentiles, table } from '../ci/timings.mjs';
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

function release(prefix, start = 0) {
  return [
    step(prefix + 'publish', start, start + 60, [
      step('Build once from the reviewed commit', start + 10, start + 50),
    ]),
    step(prefix + 'propose', start + 75, start + 105, [
      step('Validate and merge the exact promotion', start + 80, start + 100),
    ]),
    step(prefix + 'refresh', start + 120, start + 150),
  ];
}

test('time each selected portal through its own merge, keeping API and historical Web separate', async () => {
  const patient = release('portals (patient) / ');
  const support = release('portals (support) / ', 160);
  support[0].steps[0].completed_at = at(215);
  support[0].steps.push(step('Restore pinned Bazel downloads', 160, 168));
  const history = [
    [...support, ...patient],
    release('web / '),
    release('portals (clinician) / '),
  ];
  let reads = 0;
  const result = await releaseReport(
    history.map((_, id) => ({ ...run, id, head_sha: String(id) })),
    true,
    ({ id }) => {
      reads++;
      return history[id];
    },
  );
  assert.equal(reads, 3);
  assert.match(
    result,
    /patient releases · Earlier publisher[^#]*Image build \| 1 \| 40[^#]*promotion step \| 1 \| 100/,
  );
  assert.match(
    result,
    /support releases · Bazel with download cache[^#]*Image build \| 1 \| 45[^#]*promotion step \| 1 \| 260/,
  );
  assert.match(result, /clinician releases[^#]*promotion step \| 1 \| 100/);
  assert.match(result, /legacy Web releases[^#]*promotion step \| 1 \| 100/);
  assert.doesNotMatch(result, /Missing release/);
  const api = await releaseReport([{ ...run, id: 1 }], false, () => release(''));
  assert.match(api, /API releases[^#]*promotion step \| 1 \| 100/);
});

test('missing evidence is explicit and cannot improve the sample or borrow a peer merge', async () => {
  const [patient] = release('portals (patient) / ');
  const support = release('portals (support) / ');
  support[0].steps[0].conclusion = 'skipped';
  const clinician = release('portals (clinician) / ');
  clinician[1].steps[0].completed_at = null;
  const result = await releaseReport([{ ...run, id: 123 }], true, () => [
    patient,
    ...support,
    ...clinician,
  ]);
  assert.equal(result.match(/No comparable/g).length, 3);
  assert.match(result, /runs\/123\) · patient · No successful promotion/);
  assert.match(result, /support · No successful image build/);
  assert.match(result, /clinician · Incomplete or inconsistent/);
  const renamed = await releaseReport([{ ...run, id: 42 }], true, () => release('unknown / '));
  assert.match(renamed, /Unrecognized Web publisher/);
  const empty = await releaseReport([{ ...run, id: 42 }], true, () => [
    { name: 'portals', conclusion: 'skipped' },
  ]);
  assert.doesNotMatch(empty, /Missing release/);
});

test('a failed matrix peer leaves completed promotions visible without counting retries', async () => {
  const attempts = [
    { ...run, id: 42, conclusion: 'failure' },
    { ...run, id: 43, head_sha: 'other', run_attempt: 2 },
  ];
  const held = release('portals (patient) / ');
  held[1].conclusion = 'failure';
  const result = await releaseReport(attempts, true, ({ id }) => {
    assert.equal(id, 42);
    return [...held, ...release('portals (support) / ')];
  });
  assert.match(result, /support releases[^#]*promotion step \| 1 \| 100/);
  assert.match(result, /patient · No successful promotion step/);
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
