import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { assess, snapshot, render, warnings } from '../ci/build-performance.mjs';

const at = (n) => new Date(n * 1000).toISOString();
const run = (id, extra = {}) => ({
  id,
  head_sha: id.toString(16).padStart(40, '0'),
  run_attempt: 1,
  created_at: at(1000 * id),
  updated_at: at(1000 * id + 500),
  event: 'pull_request',
  path: '.github/workflows/bazel.yml',
  conclusion: 'success',
  head_repository: { full_name: 'GeekEast/nestjs-101' },
  ...extra,
});
const steps = {
  Linux: [
    'Restore Bazel actions from main',
    'Restore pinned Bazel downloads',
    'Build and test from a clean checkout',
    'Exercise the release entry points without registry credentials',
    'Compile and test again with networking blocked by the kernel',
  ],
  Windows: [
    'Restore pinned Bazel downloads',
    'Fetch Windows test dependencies',
    'Compile and test Windows from downloaded dependencies',
  ],
};
function jobs(r, seconds = 60) {
  return Object.entries(steps).map(([os, names]) => {
    const start = r.id * 1000;
    const spans = [
      ...names,
      'Set up Node · on demand · downloads hit · actions ' +
        (os === 'Linux' ? 'fallback' : 'off'),
    ];
    return {
      name: 'bazel (' + (os === 'Linux' ? 'ubuntu' : 'windows') + '-latest)',
      id: r.id * 10 + (os === 'Linux' ? 1 : 2),
      run_attempt: 1,
      head_sha: r.head_sha,
      conclusion: 'success',
      started_at: at(start),
      completed_at: at(start + 200 + seconds),
      steps: spans.map((name, i) => ({
        name,
        conclusion: 'success',
        started_at: at(start + i * 10),
        completed_at: at(start + i * 10 + (i === spans.length - 1 ? seconds : 5)),
      })),
    };
  });
}

test('use a disjoint reference, a practical floor and repeat evidence before warning', () => {
  const baseline = Array(20).fill(100);
  const sample = (current, last = 100, prior = 100, b = baseline) =>
    assess([current, last, prior, ...b]);
  assert.equal(sample(130, 130, 130, baseline.slice(0, 7)).state, 'learning');
  assert.equal(sample(124, 130, 130).state, 'normal');
  assert.equal(sample(125).state, 'watch');
  assert.equal(sample(125, 90, 135).state, 'regression');
  assert.equal(sample(100, 150, 155).state, 'normal');
  assert.equal(sample(9, 10, 10, Array(9).fill(1)).state, 'normal');
  const variable = sample(126, 135, 145, [50, 65, 80, 100, 105, 120, 150, 155]);
  assert.equal(variable.state, 'normal');
  assert.equal(variable.p95, null);
  assert.equal(sample(900, 900, 900).p95, 100);
  assert.equal(sample(900, 900, 900).p50, 100);
  assert.equal(sample(900, 900, 900).n, 20);
});

test('same event, source and policy only, no duplicate, future, retry or incomplete evidence', async () => {
  const current = run(55, { conclusion: null, status: 'in_progress' });
  const old = run(44);
  const prior = [
    run(56),
    run(54, { updated_at: at(55001) }),
    run(53, { head_sha: current.head_sha }),
    run(52, { conclusion: 'failure' }),
    run(51, { run_attempt: 2 }),
    run(50, { event: 'push' }),
    run(49, { head_repository: { full_name: 'unknown/fork' } }),
    run(48, { path: 'other.yml' }),
    run(47, { head_sha: 'unknown' }),
    run(46),
    run(45, { head_sha: old.head_sha }),
    old,
    run(42),
    run(41),
  ];
  const called = [];
  const report = await snapshot(current, prior.reverse(), (r) => {
    called.push(r.id);
    const pair = jobs(r);
    if (r.id === 46) pair[0].steps.pop();
    if (r.id === 45)
      pair[1].steps.at(-1).name = 'Set up Node · on demand · downloads miss · actions off';
    if (r.id === 42) pair[0].steps[0].completed_at = null;
    if (r.id === 41) pair[1].run_attempt = 2;
    return pair;
  });
  assert.deepEqual(called, [55, 46, 45, 42, 41]);
  assert.deepEqual(
    report.history.map((r) => r.id),
    called,
  );
  assert.equal(report.history[1].Linux.cache, null);
  assert.equal(report.history[3].Linux, null);
  assert.equal(report.history[4].Windows, null);
  assert.equal(report.platforms.Windows.previous, 2);
  assert.equal(report.platforms.Linux.previous, 2);
  assert.match(render(report), /learning/);
  assert.deepEqual(warnings(report), []);
  assert.doesNotMatch(JSON.stringify(report), /unknown\/fork|Set up Node/);
});

test('bound reads, keep both platforms independent and expose the runs behind a regression', async () => {
  let reads = 0;
  const report = await snapshot(
    run(50),
    Array.from({ length: 49 }, (_, i) => run(i + 1)),
    (r) => {
      reads++;
      const pair = jobs(r);
      if (r.id >= 49) pair[1] = jobs(r, 180)[1];
      return pair;
    },
  );
  assert.ok(reads <= 31);
  assert.equal(report.platforms.Windows.metrics.Job.state, 'regression');
  assert.equal(report.platforms.Linux.metrics.Job.state, 'normal');
  assert.deepEqual(warnings(report), [
    'Windows Job took 380s against a 260s median. Check the Bazel performance report.',
  ]);
  const markdown = render(report);
  assert.match(markdown, /Windows/);
  assert.match(markdown, /regression/);
  assert.match(markdown, /actions\/runs\/50\/job\/502/);
  assert.match(markdown, /actions\/runs\/49/);
});

test('warn on a sustained fetch regression and stop on recovery, with a separate main baseline', async () => {
  const push = (id) => run(id, { event: 'push', head_branch: 'main' });
  const history = Array.from({ length: 14 }, (_, i) => push(i + 1));
  const replay = (id) =>
    snapshot(push(id), [...history, run(30)], (r) => {
      const pair = jobs(r);
      const fetch = pair[1].steps[1];
      if ([12, 13].includes(r.id)) {
        fetch.completed_at = at(r.id * 1000 + 50);
        pair[1].steps[2].started_at = fetch.completed_at;
        pair[1].steps[2].completed_at = at(r.id * 1000 + 55);
      }
      return pair;
    });
  const first = await replay(12);
  assert.equal(first.platforms.Windows.metrics.Fetch.state, 'watch');
  assert.deepEqual(warnings(first), []);
  const repeated = await replay(13);
  assert.equal(warnings(repeated).length, 1);
  assert.match(warnings(repeated)[0], /Windows Fetch took 40s/);
  assert.deepEqual(warnings(await replay(14)), []);
});

test('a missing or malformed step never supplies zero or lets a prior revision stand for the current one', async () => {
  for (const change of [
    (j) => j.steps.splice(0, 1),
    (j) => j.steps.push(j.steps[0]),
    (j) => (j.steps[0].conclusion = 'skipped'),
    (j) => (j.steps[1].started_at = at(0)),
    (j) => (j.steps[1].started_at = j.steps[0].started_at),
    (j) => (j.steps[0].completed_at = at(1)),
    (j) => (j.steps[0].started_at = null),
    (j) => (j.conclusion = 'failure'),
    (j) => (j.head_sha = run(90).head_sha),
  ]) {
    const r = await snapshot(run(10), [run(1)], (x) => {
      const pair = jobs(x);
      if (x.id === 10) change(pair[0]);
      return pair;
    });
    assert.equal(r.platforms.Linux, null);
    assert.match(render(r), /missing/i);
    assert.equal(warnings(r).length, 1);
    assert.ok(r.platforms.Windows);
  }
  for (const current of [
    run(1, { run_attempt: 2 }),
    run(1, { event: 'workflow_dispatch' }),
    run(1, { event: 'push', head_branch: 'other' }),
  ])
    await assert.rejects(snapshot(current, [], jobs));
});

test('the advisory tolerates skipped PR-only impact on main but requires both direct successes', () => {
  const { gate, impact, performance } = parse(
    readFileSync('.github/workflows/bazel.yml', 'utf8'),
  ).jobs;
  assert.equal(impact.if, "github.event_name == 'pull_request'");
  assert.ok(gate.needs.includes('impact'));
  assert.ok(
    performance.if.startsWith(
      "!cancelled() && needs.bazel.result == 'success' && needs.gate.result == 'success' &&",
    ),
  );
  assert.ok(performance.if.includes("github.event_name == 'push'"));
});

test('the advisory has no vote in the gate, no writes, no saved PR code and bounded retention', () => {
  const workflow = parse(readFileSync('.github/workflows/bazel.yml', 'utf8'));
  const { performance, gate, bazel } = workflow.jobs;
  assert.deepEqual(performance.needs, ['bazel', 'gate']);
  assert.ok(!gate.needs.includes('performance'));
  assert.equal(performance['continue-on-error'], true);
  assert.deepEqual(performance.permissions, { contents: 'read', actions: 'read' });
  assert.match(performance.if, /run_attempt == 1/);
  assert.match(performance.if, /head.repo.full_name == github.repository/);
  assert.equal(performance.steps[0].with['persist-credentials'], false);
  const upload = performance.steps.at(-1);
  assert.match(upload.uses, /^actions\/upload-artifact@[a-f0-9]{40}$/);
  assert.equal(upload.with['retention-days'], 30);
  assert.equal(upload.with.path, '${{ runner.temp }}/build-performance.json');
  const names = bazel.steps.map((s) => s.name);
  for (const name of Object.values(steps).flat()) assert.ok(names.includes(name), name);
  const label = names.find((n) => n?.startsWith('Set up Node · on demand'));
  assert.match(label, /steps\.downloads\.outputs\.cache-hit/);
  assert.match(label, /steps\.actions-cache\.outputs\.cache-matched-key/);
});
