import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { validatePR, targets, matchingRun } from './dev-promotion.mjs';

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
    check: () =>
      validatePR(
        pr,
        { target, repo, base, head, revision, digest, bot: 'careflow-test[bot]' },
        read,
      ),
  };
}

test('Dev promotions can follow a peer release and only a peer release', () => {
  for (const key of Object.keys(targets)) {
    const { state, check } = sample(key);
    check();
    state.since = targets[key === 'web' ? 'api' : 'web'].file + '\0';
    check();
    state.since = Object.keys(targets)
      .filter((name) => name !== key)
      .map((name) => targets[name].file + '\0')
      .join('');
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

test('allow the configured app and reject unrelated bots', () => {
  const { pr, check } = sample('api');
  pr.user.login = 'careflow-test[bot]';
  check();
  pr.user.login = 'untrusted[bot]';
  assert.throws(check);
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

test('successful dispatches, unrelated actors, forks and other revisions cannot unlock a merge', () => {
  const expected = { head: 'e'.repeat(40), repo: 'owner/project', bot: 'release[bot]' };
  const run = {
    head_sha: expected.head,
    head_repository: { full_name: expected.repo },
    actor: { login: expected.bot },
    event: 'pull_request',
    conclusion: 'success',
  };
  const invalid = [
    { ...run, event: 'workflow_dispatch' },
    { ...run, actor: { login: 'someone' } },
    { ...run, head_sha: 'f'.repeat(40) },
    { ...run, head_repository: { full_name: 'fork/project' } },
  ];
  assert.equal(matchingRun(invalid, expected), undefined);
  assert.equal(matchingRun([...invalid, run], expected), run);
});

test('only single-record PRs use the focused pull request checks. Infrastructure still needs approval', () => {
  const workflow = (name) => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'));
  const pins = ['api', 'web', 'patient', 'clinician', 'support'].map((k) => targets[k].file);
  for (const name of ['verify', 'cloud', 'bazel'])
    assert.deepEqual(workflow(name).on.pull_request['paths-ignore'], pins);
  const checks = workflow('dev-promotion');
  assert.deepEqual(Object.keys(checks.on), ['pull_request']);
  assert.deepEqual(checks.permissions, { contents: 'read' });
  assert.deepEqual(checks.jobs.validate.strategy.matrix.check, [
    'verify',
    'offline',
    'bazel-gate',
  ]);
  assert.deepEqual(checks.on.pull_request.paths, pins);
  assert.equal(checks.jobs.validate.if, 'github.event.pull_request.changed_files == 1');
  assert.match(checks.jobs.validate.name, /changed_files == 1 && matrix.check/);
  assert.doesNotMatch(JSON.stringify(checks), /secrets\.|pull_request_target|id-token/);
  const { publish, propose } = workflow('publish-cloud').jobs;
  assert.equal(propose.permissions.actions, 'read');
  assert.equal(propose.environment, 'dev-promotion');
  const caller = workflow('publish-web').jobs.web;
  const required = workflow('publish-cloud').on.workflow_call.secrets;
  assert.deepEqual(Object.keys(caller.secrets).sort(), Object.keys(required).sort());
  for (const key of ['PROMOTION_CLIENT_ID', 'PROMOTION_PRIVATE_KEY']) {
    assert.equal(required[key].required, true);
    assert.equal(caller.secrets[key], '${{ secrets.' + key + ' }}');
    assert.ok(!JSON.stringify(publish).includes(key));
  }
  assert.equal(publish.environment, undefined);
  assert.equal(
    propose.steps.find((s) => s.id === 'proposal').with.token,
    '${{ steps.app.outputs.token }}',
  );
  assert.equal(publish.permissions.actions, undefined);
  assert.equal(propose.permissions['id-token'], undefined);
  assert.equal(propose.concurrency.group, 'careflow-dev-promotion');
  assert.equal(
    propose.steps.at(-1).env.HEAD_SHA,
    '${{ steps.proposal.outputs.pull-request-head-sha }}',
  );
  assert.equal(workflow('dev-terraform').jobs.apply.environment, 'dev-apply');
});

test('the Preview-only merge title holds only Dev publication for that push', () => {
  const load = (name) => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'));
  const web = load('publish-web').jobs;
  const hold =
    "(github.event_name != 'push' || (github.event.head_commit.message && !startsWith(github.event.head_commit.message, '[preview-only] ')))";
  for (const entry of [load('publish-cloud').jobs.publish, web.web, web.select]) {
    assert.ok(entry.if.startsWith("github.ref == 'refs/heads/main' && " + hold));
  }
  assert.equal(web.portals.needs, 'select');
  for (const workflow of ['verify', 'cloud', 'bazel', 'private-preview']) {
    assert.doesNotMatch(JSON.stringify(load(workflow)), /\[preview-only\]/);
  }
});
