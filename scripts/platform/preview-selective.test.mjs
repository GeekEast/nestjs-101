import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';
import { publisher } from '../ci/components.mjs';
import { file, marker, serialize } from './preview-record.mjs';
import {
  commit,
  deliver,
  describe,
  fingerprints,
  plan,
  selection,
  tag,
} from './preview-selective.mjs';

const head = 'b'.repeat(40);
const revision = 'a'.repeat(40);
const hashes = { api: '1'.repeat(64), web: '2'.repeat(64) };
const api = { revision, fingerprint: hashes.api, digest: 'sha256:' + '3'.repeat(64) };
const web = { revision, fingerprint: hashes.web, digest: 'sha256:' + '4'.repeat(64) };
const release = { number: 18, head: revision, api, web };
const record = serialize({ release });
const sqs = '5'.repeat(64);
const state = () =>
  new Map([
    [file(18), record],
    [marker(release), ''],
  ]);
const registry = () =>
  new Map([
    [tag(18, 'api', api), api.digest],
    [tag(18, 'web', web), web.digest],
    ['preview-sqs-' + sqs, 'sha256:' + sqs],
  ]);
const unexpected = () => assert.fail('unexpected side effect');

test('same-PR reuse retains build revisions and advances only the publication head', () => {
  const images = registry();
  const choice = plan(state(), 18, head, hashes, (key) => images.get(key));
  assert.equal(selection(choice), 'none');
  const result = deliver(choice, sqs, (key) => images.get(key), unexpected);
  assert.deepEqual(result.release, { ...release, head });
  const store = { read: state, write: unexpected };
  assert.equal(
    commit(result, 18, head, store, () => revision),
    'stale',
  );
  assert.throws(() => commit(result, 19, head, store, unexpected), /Unexpected preview/);
  assert.throws(() => commit(result, 18, revision, store, unexpected), /Unexpected preview/);
  assert.ok(tag(999999999, 'web', web).length <= 128);
});

test('cross-PR, truncated, unmarked and legacy records never authorize a skip', () => {
  for (const raw of ['{', record, serialize({ release: { ...release, number: 19 } })]) {
    const candidate = new Map([[file(18), raw]]);
    const choice = plan(candidate, 18, head, hashes, unexpected);
    assert.equal(selection(choice), 'both');
  }
  assert.equal(selection(plan(state(), 19, head, hashes, unexpected)), 'both');
  const old = new Map([['preview-18-' + revision, api.digest]]);
  assert.equal(selection(plan(state(), 18, head, hashes, (key) => old.get(key))), 'both');
});

test('unknown inputs force fresh keys and a rebuild only for that component', () => {
  const bad = { api: { error: 'unsupported' }, web };
  const values = fingerprints(bad);
  assert.notEqual(values.api, fingerprints(bad).api);
  const choice = plan(state(), 18, head, values, (key) => registry().get(key));
  assert.equal(selection(choice), 'api');
  assert.equal(choice.api.revision, head);
  assert.deepEqual(choice.web, web);
  assert.throws(() => plan(state(), 18, head, {}, unexpected), /fingerprint/);
});

test('a missing tag rebuilds one image, a changed digest or mid-run loss stops publication', () => {
  const images = registry();
  const lookup = (key) => images.get(key);
  const choice = plan(state(), 18, head, hashes, lookup);
  const key = tag(18, 'web', web);
  images.delete(key);
  assert.throws(() => deliver(choice, sqs, lookup, unexpected), /Missing or changed/);
  assert.equal(selection(plan(state(), 18, head, hashes, lookup)), 'web');
  images.set(key, api.digest);
  assert.throws(() => plan(state(), 18, head, hashes, lookup), /Unexpected digest/);
  assert.throws(() => deliver(choice, sqs, lookup, unexpected), /Missing or changed/);
});

test('partial push cannot produce a record and retry leaves the existing immutable tag alone', () => {
  const images = registry();
  const lookup = (key) => images.get(key);
  const choice = plan(new Map(), 18, head, hashes, lookup);
  const calls = [];
  const push = (key, image) => {
    calls.push(image);
    if (calls.length === 2) throw Error('unavailable');
    images.set(key, image === 'review:app' ? api.digest : web.digest);
  };
  assert.throws(() => deliver(choice, sqs, lookup, push), /unavailable/);
  const result = deliver(choice, sqs, lookup, push);
  assert.deepEqual(calls, ['review:app', 'review:web', 'review:web']);
  assert.equal(result.release.api.revision, head);
  assert.equal(result.release.web.digest, web.digest);
});

test('registry errors and malformed responses never count as missing tags', () => {
  const read = (status, stdout, stderr) =>
    describe('example', () => ({ status, stdout, stderr }));
  assert.equal(read(0, api.digest + '\n'), api.digest);
  assert.equal(read(254, '', '(ImageNotFoundException)'), undefined);
  assert.throws(() => read(254, '', '(AccessDeniedException)'), /verify/);
  assert.throws(() => read(0, 'None'), /verify/);
});

test('selective mode preserves readiness, gates activation and isolates privileged jobs', () => {
  const { gate, plan, build, publish, commit, activate } = parse(
    readFileSync(publisher, 'utf8'),
  ).jobs;
  const check = gate.steps.at(-1);
  assert.equal(check.env.SELECTIVE, "${{ vars.CAREFLOW_SELECTIVE_PREVIEWS == 'true' }}");
  assert.match(check.run, /if \[\[ "\$SELECTIVE" == true \]\]; then exit 0; fi[\s\S]*DELETE/);
  assert.deepEqual(plan.permissions, { contents: 'read', 'id-token': 'write' });
  assert.doesNotMatch(
    plan.steps.find((s) => s.id === 'inputs').run,
    /checkout|worktree|submodule|docker/,
  );
  assert.match(plan.steps.at(-1).run, /else\s+echo "build=both"/);
  assert.equal(build.needs, 'plan');
  assert.equal(build.env.BUILD_IMAGES, '${{ needs.plan.outputs.build }}');
  for (const step of [build.steps.at(-1), publish.steps[1], publish.steps[2]])
    assert.equal(step.if, "needs.plan.outputs.build != 'none'");
  const enabled = "needs.gate.outputs.selective == 'true'";
  assert.equal(publish.steps.find((s) => s.id === 'selective').if, enabled);
  for (const step of publish.steps.filter((s) => /docker (build|push)|pushed-tags/.test(s.run)))
    assert.equal(step.if, "needs.gate.outputs.selective != 'true'");
  assert.equal(commit.if, enabled);
  assert.deepEqual(commit.permissions, { contents: 'read', 'pull-requests': 'read' });
  assert.equal(commit.environment, 'dev-promotion');
  assert.deepEqual(
    commit.steps[1],
    parse(readFileSync(publisher, 'utf8')).jobs.record.steps[1],
  );
  assert.equal(commit.steps[2].env.PREVIEW_STATE_TOKEN, '${{ steps.writer.outputs.token }}');
  assert.equal(commit.steps[2].env.GH_TOKEN, '${{ github.token }}');
  assert.doesNotMatch(
    JSON.stringify(plan),
    /PREVIEW_STATE_TOKEN|PROMOTION_|create-github-app-token/,
  );
  assert.deepEqual(commit.needs, ['gate', 'publish']);
  assert.doesNotMatch(JSON.stringify(commit), /artifact|docker|id-token|aws/);
  assert.match(
    activate.if,
    /needs.commit.result == 'success' && needs.commit.outputs.result == 'written'/,
  );
});
