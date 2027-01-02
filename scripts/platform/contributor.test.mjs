import assert from 'node:assert/strict';
import test from 'node:test';
import {
  contributor,
  diagnoseChange,
  diagnosePromotion,
  diagnosePreview,
} from './contributor.mjs';

const privateText = 'private.example.invalid';
const head = 'f'.repeat(40);
const component = 'clinician';
const run = {
  id: 123,
  run_attempt: 2,
  head_sha: head,
  head_branch: 'main',
  path: '.github/workflows/publish-web.yml',
  event: 'push',
  status: 'completed',
};
function job(name, conclusion = 'success', steps = []) {
  return {
    run_id: run.id,
    run_attempt: run.run_attempt,
    head_sha: head,
    name: 'portals (clinician) / ' + name,
    status: 'completed',
    conclusion,
    steps,
  };
}
const step = (name, conclusion = 'success') => ({ name, conclusion });
const publish = job('publish', 'success', [
  step('Check new dependencies outside the promotion lock'),
]);
const merge = step('Validate and merge the exact promotion');
const jobs = (...list) => ({ total_count: list.length, jobs: list });
function promotion(result, meta = run, target = component) {
  return diagnosePromotion(target, '123', async (tool, args) => {
    assert.equal(tool, 'gh');
    const path = args.at(-1);
    assert(path.startsWith('repos/GeekEast/nestjs-101/actions/runs/123'));
    if (path.endsWith('/123')) return JSON.stringify(meta);
    assert(path.endsWith('/attempts/2/jobs?per_page=100'));
    return JSON.stringify(result);
  });
}

test('offline planning reports CI impact and policy failure without listing private paths', async () => {
  const calls = [];
  const plan = await diagnoseChange(async (tool, args) => {
    calls.push(tool);
    if (tool === 'git')
      return args[0] === 'diff'
        ? 'docs/labs.md\0'
        : 'apps/web/src/patient/' + privateText + '.tsx\0';
    throw Error(privateText);
  });
  assert.deepEqual(calls, ['git', 'git', process.execPath]);
  assert.equal(plan.code, 1);
  assert.deepEqual(plan.checks, ['browser', 'cluster', 'bazel']);
  assert.deepEqual(plan.portals, ['patient']);
  assert.doesNotMatch(JSON.stringify(plan), /private\.example|https?:/);
  const clean = await diagnoseChange(async () => '');
  assert.equal(clean.code, 0);
  assert.equal(clean.files, 0);
  const unknown = await diagnoseChange(async (tool) => (tool === 'git' ? 'new-file\0' : ''));
  assert.equal(unknown.checks.length, 4);
  const failed = await diagnoseChange(async () => {
    throw Error(privateText);
  });
  assert.equal(failed.code, 2);
  assert.doesNotMatch(JSON.stringify(failed), /private\.example/);
});

test('preview rejects a moved head before cluster access and omits tool diagnostics', async () => {
  const calls = [];
  const stale = await diagnosePreview('42', 'a'.repeat(40), async (tool) => {
    calls.push(tool);
    return head;
  });
  assert.deepEqual(calls, ['gh']);
  assert.equal(stale.state, 'head-changed');
  const missing = await diagnosePreview('42', undefined, async () => {
    throw Error(privateText);
  });
  assert.equal(missing.code, 2);
  assert.doesNotMatch(JSON.stringify(missing), /private\.example/);
});

test('distinguish a held image from a failed observation, pin failure or missing evidence', async () => {
  const held = await promotion(jobs(publish, job('admit', 'skipped')));
  assert.equal(held.state, 'held');
  assert.match(held.runbook, /needs-a-new-api/);
  assert.equal((await promotion(jobs(publish))).state, 'incomplete');
  const stopped = await promotion(
    jobs(publish, job('admit / observe', 'failure', [step(privateText, 'failure')])),
  );
  assert.equal(stopped.state, 'observation-failed');
  assert.doesNotMatch(JSON.stringify(stopped), /private\.example/);
  const pin = await promotion(
    jobs(
      publish,
      job('admit / observe'),
      job('admit / propose', 'failure', [step('Pin the published release', 'failure')]),
      job('retry', 'skipped'),
    ),
  );
  assert.equal(pin.state, 'pin-failed');
  assert.equal(pin.code, 1);
});

test('scope retries to the requested component and do not infer deployment from a completed job', async () => {
  const other = {
    ...job('admit / propose', 'success', [merge]),
    name: 'portals (patient) / admit / propose',
  };
  const first = job('admit / propose', 'success', [step(merge.name, 'skipped')]);
  assert.equal((await promotion(jobs(publish, first, other))).state, 'no-merge');
  const retry = job('retry / propose', 'success', [merge]);
  const accepted = await promotion(jobs(publish, first, other, retry, job('last', 'skipped')));
  assert.equal(accepted.state, 'merged');
  assert.match(accepted.next, /dev:release/);
  assert.equal(
    (await promotion(jobs(publish, first, { ...retry, status: 'queued', conclusion: null })))
      .state,
    'pending',
  );
  const api = { ...run, path: '.github/workflows/publish-cloud.yml' };
  const bare = (j) => ({ ...j, name: j.name.split(' / ').slice(1).join(' / ') });
  assert.equal((await promotion(jobs(bare(publish), bare(retry)), api, 'api')).state, 'merged');
});

test('a failed refresh after merge needs a runtime check, not another publication', async () => {
  const merged = job('admit / propose', 'success', [merge]);
  const result = await promotion(jobs(publish, merged, job('admit / refresh', 'failure')));
  assert.equal(result.state, 'refresh-failed');
  assert.match(result.next, /dev:release/);
  assert.equal((await promotion(jobs(job('publish', 'failure')))).state, 'publish-failed');
  const stopped = await promotion(jobs(publish, job('admit', 'skipped')), {
    ...run,
    conclusion: 'cancelled',
  });
  assert.equal(stopped.state, 'incomplete');
});

test('invalid arguments do not invoke tools', async () => {
  let calls = 0;
  for (const args of [
    ['change', 'extra'],
    ['preview', '1', head.slice(0, 8)],
    ['preview', '0'],
    ['preview', '1', head, 'extra'],
    ['promotion', 'web', '123'],
    ['promotion', 'api', '123/attempts'],
  ])
    await assert.rejects(contributor(args, () => calls++));
  assert.equal(calls, 0);
});

test('reject other workflows, revisions, attempts, partial pages and ambiguous jobs', async () => {
  const propose = job('admit / propose', 'success', [merge]);
  for (const result of [
    jobs(publish, { ...propose, run_attempt: 1 }),
    jobs(publish, { ...propose, head_sha: 'b'.repeat(40) }),
    jobs(publish, propose, propose),
    { ...jobs(publish, propose), total_count: 120 },
  ]) {
    assert.equal((await promotion(result)).code, 2);
  }
  for (const meta of [
    { head_branch: 'other' },
    { event: 'pull_request' },
    { path: 'unknown' },
    { id: 124 },
  ])
    assert.equal((await promotion(jobs(publish, propose), { ...run, ...meta })).code, 2);
});
