import assert from 'node:assert/strict';
import { test } from 'node:test';
import { candidates, rollout, stages } from './devlake-trace.mjs';

const time = (s) => new Date(1700000000000 + s * 1000).toISOString();
const run = { id: 17, head_sha: 'a'.repeat(40), created_at: time(0) };
const pin = 'b'.repeat(40);
const digest = 'sha256:' + 'c'.repeat(64);
const image = { revision: run.head_sha, digest };
const healthy = {
  pin,
  ...image,
  ok: true,
  parity: true,
  sync: 'Synced',
  phase: 'Succeeded',
  health: 'Healthy',
  analysis: 'Successful',
  target: 'abc123',
  active: 'abc123',
  progressingAt: time(110),
  healthyAt: time(133),
};
const check = (o) => rollout(pin, image.revision, digest, time(90), o);

test('a merged pin cannot manufacture an observed switch or a successful analysis', () => {
  assert.deepEqual(check(), { state: 'Unobserved' });
  for (const change of [
    { pin: run.head_sha },
    { revision: pin },
    { digest: 'sha256:' + 'd'.repeat(64) },
    { health: 'Progressing' },
    { sync: 'OutOfSync' },
    { phase: 'Running' },
    { analysis: 'Failed' },
    { active: 'previous' },
    { parity: false },
    { ok: false },
    { target: null, active: null },
    { healthyAt: undefined },
  ]) {
    assert.deepEqual(check({ ...healthy, ...change }), { state: 'Unverified' });
  }
  assert.throws(() => check({ ...healthy, progressingAt: time(89) }), /clocks/);
  assert.throws(() => check({ ...healthy, healthyAt: time(109) }), /clocks/);
  assert.deepEqual(check(healthy), {
    state: 'Healthy',
    progress: 20,
    analysis: 23,
    healthyAt: time(133),
  });
});

const step = (name, a, b) => ({
  name,
  conclusion: 'success',
  started_at: time(a),
  completed_at: time(b),
});
const job = (name, a, b, ...steps) => ({
  name: 'portals (patient) / ' + name,
  created_at: time(a),
  started_at: time(b),
  head_sha: run.head_sha,
  run_attempt: 1,
  run_id: run.id,
  conclusion: 'success',
  steps,
});
const gate = 'Wait outside the shared promotion queue';
const exact = 'Validate and merge the exact promotion';
const jobs = [
  job(
    'publish',
    2,
    5,
    step('Build once from the reviewed commit', 8, 20),
    step('Publish immutable tag and report digest', 20, 25),
  ),
  job('admit / observe', 26, 28, step(gate, 29, 40)),
  job('admit / propose', 41, 46, { ...step(exact, 48, 48), conclusion: 'skipped' }),
  job('retry / observe', 50, 51, step(gate, 52, 63)),
  job('retry / propose', 64, 70, step(exact, 74, 91)),
];
const measure = (input) => stages(run, input, 'patient', time(90));
test('a peer win contributes queue and gate time but no second release', () => {
  const peer = { ...jobs[0], name: 'portals (support) / publish' };
  const { windows, ...parts } = measure([peer, ...jobs]);
  assert.equal(windows.length, 2);
  assert.deepEqual(parts, { queue: 17, build: 12, push: 5, gate: 22, other: 34 });
  assert.throws(
    () => measure([{ ...jobs[0], steps: [] }, ...jobs.slice(1)]),
    /Missing build evidence/,
  );
  const cached = measure([
    { ...jobs[0], steps: jobs[0].steps.map((s) => ({ ...s, conclusion: 'skipped' })) },
    ...jobs.slice(1),
  ]);
  assert.equal(cached.build, null);
  assert.equal(cached.push, null);
});
test('fail closed on overlapping clocks, mixed runs, missing evidence and reruns', () => {
  for (const change of [
    { run_attempt: 2 },
    { run_id: 18 },
    { head_sha: pin },
    { created_at: time(17) },
  ]) {
    assert.throws(() => measure([jobs[0], { ...jobs[1], ...change }, ...jobs.slice(2)]));
  }
  assert.throws(() => measure([...jobs, jobs[1]]), /ambiguous/);
  assert.throws(() => measure(jobs.slice(0, -1)), /Missing/);
  assert.throws(() => stages(run, jobs, 'patient', time(96)), /clocks/);
});

test('match each gate to exactly one immutable candidate and the selected parent', () => {
  const { windows } = measure(jobs);
  const a = '1'.repeat(40),
    b = '2'.repeat(40);
  const api = { revision: 'f'.repeat(40), digest };
  const first = a + ' 1700000030',
    last = b + ' 1700000053';
  const read =
    (log = last + '\n' + first, override = {}) =>
    (cmd, key) => {
      if (cmd === 'log') return log;
      if (key.endsWith('candidate.json'))
        return JSON.stringify({
          portal: 'patient',
          base: key.startsWith(a) ? run.head_sha : pin,
          candidate: { ...image, api, ...override },
        });
      return JSON.stringify(api);
    };
  const select = (reader, base = pin) => candidates('patient', image, base, windows, reader);
  assert.equal(select(read()), b);
  assert.throws(() => select(read(first)), /one candidate/);
  assert.throws(() => select(read([first, last, last].join('\n'))), /one candidate/);
  assert.throws(() => select(read(undefined, { digest: 'wrong' })));
  assert.throws(() => select(read(undefined, { api: image })));
  assert.throws(() => select(read(), run.head_sha));
});
