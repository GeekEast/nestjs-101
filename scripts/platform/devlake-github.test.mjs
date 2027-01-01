import assert from 'node:assert/strict';
import { test } from 'node:test';
import { affected, observations, pinOnly, pullRequests } from './devlake-github.mjs';
import { targets } from './dev-pins.mjs';

const request = {
  number: 42,
  head: { sha: 'a'.repeat(40) },
  merge_commit_sha: 'b'.repeat(40),
  created_at: '2026-01-01T00:00:00Z',
  merged_at: '2026-01-01T01:00:00Z',
};
const run = {
  id: 1,
  head_sha: request.head.sha,
  created_at: '2026-01-01T00:01:00Z',
  updated_at: '2026-01-01T00:02:00Z',
  run_attempt: 1,
  conclusion: 'success',
  pull_requests: [],
};
const pulls = pullRequests([request], () => 'API');

test('only merged, sanitized records go to DevLake and the merge drives image impact', () => {
  const input = { ...request, title: 'private', body: 'private', user: { login: 'private' } };
  const records = pullRequests([input, { ...input, merged_at: null }], (merge) => {
    assert.equal(merge, request.merge_commit_sha);
    return 'API';
  });
  assert.deepEqual(records, pulls);
  assert.doesNotMatch(JSON.stringify(records), /private/);
  assert.throws(() => pullRequests([{ ...request, merge_commit_sha: '--help' }]));
});

test('a shared input affects several images but only a sole pin edit is a Dev pin', () => {
  const same = { fingerprint: 'same', files: [] };
  const changed = { fingerprint: 'changed', files: [] };
  const base = { api: same, patient: same, clinician: same, support: same };
  assert.equal(affected(base, base), 'No image change');
  assert.equal(
    affected({ ...base, patient: changed, support: changed }, base),
    'Patient, Support',
  );
  assert.equal(affected({ ...base, api: { error: 'missing' } }, base), 'Unknown');
  const pin = targets.clinician.file + '\0';
  assert.equal(pinOnly(pin), 'Dev pin · Clinician');
  assert.equal(pinOnly(pin + 'README.md\0'), undefined);
});

test('match a unique final head while the PR was open and respect explicit references', async () => {
  const collect = (requests, changes) =>
    observations(requests, {
      verify: changes.map((change, i) => ({ ...run, id: i + 1, ...change })),
      bazel: [],
      cloud: [],
    });
  const cases = await collect(pulls, [
    {},
    { head_sha: request.merge_commit_sha },
    { created_at: '2026-01-01T02:00:00Z' },
    { created_at: '2025-12-31T23:00:00Z' },
    { pull_requests: [{ number: 999 }] },
  ]);
  assert.deepEqual(
    cases.map((r) => r.pr),
    [42, null, null, null, null],
  );
  const ambiguous = await collect(
    [...pulls, { ...pulls[0], pullRequestKey: 43 }],
    [{}, { pull_requests: [{ number: 43 }] }],
  );
  assert.deepEqual(
    ambiguous.map((r) => r.pr),
    [null, 43],
  );
});

test('keep failed and cancelled runs, exclude retries and missing times, deduplicate by run ID', async () => {
  const verify = [
    run,
    run,
    { ...run, id: 2, conclusion: 'failure' },
    { ...run, id: 3, conclusion: 'cancelled' },
    { ...run, id: 4, run_attempt: 2 },
    { ...run, id: 5, updated_at: request.created_at },
    { ...run, id: 6, conclusion: null },
  ];
  const result = await observations(pulls, { verify, bazel: [], cloud: [] });
  assert.deepEqual(
    result.map((r) => [r.outcome, r.seconds]),
    [
      ['success', 60],
      ['failure', 60],
      ['cancelled', null],
      ['retry', null],
      ['success', null],
      ['other', null],
    ],
  );
});

test('count matrix jobs independently of workflow success and bound the API calls', async () => {
  let calls = 0;
  const bazel = Array.from({ length: 21 }, (_, i) => ({ ...run, id: i + 1 }));
  const result = await observations(pulls, { verify: [], bazel, cloud: [] }, async () => {
    calls++;
    return [{ name: 'bazel (ubuntu-latest)', run_attempt: 1, conclusion: 'skipped' }];
  });
  assert.equal(calls, 20);
  assert.equal(result.length, 61);
  assert.deepEqual(
    result.slice(0, 3).map((r) => [r.series, r.outcome, r.seconds]),
    [
      ['Bazel', 'success', 60],
      ['Linux', 'skipped', null],
      ['Windows', 'other', null],
    ],
  );
});
