import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { validatePR, targets } from './dev-promotion.mjs';

function sample(target) {
  const repo = 'owner/project';
  const base = 'a'.repeat(40),
    head = 'b'.repeat(40),
    revision = 'c'.repeat(40),
    digest = 'sha256:' + 'd'.repeat(64);
  const ref = (ref, sha) => ({ repo: { full_name: repo }, ref, sha });
  const pr = {
    state: 'open',
    draft: false,
    user: { login: 'github-actions[bot]' },
    base: ref('main', base),
    head: ref(targets[target].branch, head),
  };
  const { file } = targets[target];
  const state = {
    parent: base,
    blob: JSON.stringify({ revision, digest }, null, 2) + '\n',
    mode: '100644',
    changes: file + '\0',
    since: '',
  };
  const read = (cmd, ...args) => {
    switch (cmd) {
      case 'merge-base':
        assert.deepEqual(args, ['--is-ancestor', revision, base]);
        return '';
      case 'show':
        return state.parent;
      case 'diff':
        return args.at(-1) === head ? state.changes : state.since;
      case 'ls-tree':
        return state.mode + ' blob abc';
      case 'cat-file':
        assert.deepEqual(args, ['blob', head + ':' + file]);
        return state.blob;
      default:
        throw Error('Unexpected git call');
    }
  };
  return {
    pr,
    state,
    check: () => validatePR(pr, { target, repo, base, head, revision, digest }, read),
  };
}

test('Dev promotions can follow a peer release and only a peer release', () => {
  for (const key of ['web', 'api']) {
    const { state, check } = sample(key);
    check();
    state.since = targets[key === 'web' ? 'api' : 'web'].file + '\0';
    check();
    for (const file of [
      targets[key].file,
      'apps/api/src/main.ts',
      '.github/workflows/cloud.yml',
    ]) {
      state.since = file + '\0';
      assert.throws(check);
    }
  }
});

test('reject fork, user edits, stale base or head, extra changes, links and a different published pin', () => {
  for (const mutate of [
    ({ pr }) => (pr.head.repo.full_name = 'fork/project'),
    ({ pr }) => (pr.user.login = 'other'),
    ({ pr }) => (pr.head.ref = targets.api.branch),
    ({ pr }) => (pr.head.sha = 'e'.repeat(40)),
    ({ pr }) => (pr.base.sha = 'f'.repeat(40)),
    ({ pr }) => (pr.base.ref = 'prod'),
    ({ pr }) => (pr.draft = true),
    ({ state }) => (state.parent += ' other'),
    ({ state }) => (state.mode = '120000'),
    ({ state }) => (state.changes += 'another-file\0'),
    ({ state }) => (state.blob = state.blob.replace('dddd', 'aaaa')),
    ({ state }) => (state.blob = state.blob.replace('cccc', 'aaaa')),
    ({ state }) => (state.blob = state.blob.replace('{', '{"extra":1,')),
  ]) {
    const fixture = sample('web');
    mutate(fixture);
    assert.throws(fixture.check);
  }
});

test('only Dev records use the read-only dispatch checks. Infrastructure still needs approval', () => {
  const workflow = (name) => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'));
  const pins = [targets.api.file, targets.web.file];
  for (const name of ['verify', 'cloud'])
    assert.deepEqual(workflow(name).on.pull_request['paths-ignore'], pins);
  const checks = workflow('dev-promotion');
  assert.deepEqual(Object.keys(checks.on), ['workflow_dispatch']);
  assert.deepEqual(checks.permissions, { contents: 'read', 'pull-requests': 'read' });
  assert.deepEqual(checks.jobs.validate.strategy.matrix.check, ['verify', 'offline']);
  assert.equal(checks.jobs.validate.name, '${{ matrix.check }}');
  const { publish, propose } = workflow('publish-cloud').jobs;
  assert.equal(publish.permissions.actions, undefined);
  assert.equal(propose.permissions['id-token'], undefined);
  assert.equal(propose.concurrency.group, 'careflow-dev-promotion');
  assert.equal(
    propose.steps.at(-1).env.HEAD_SHA,
    '${{ steps.proposal.outputs.pull-request-head-sha }}',
  );
  assert.equal(workflow('dev-terraform').jobs.apply.environment, 'dev-apply');
});
