// Run privileged steps only from a reviewed main checkout. Never execute PR files.
import { readFileSync, appendFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }).trimEnd();
const git = (...args) => {
  const output = execFileSync('git', args, { encoding: 'utf8' });
  return args[0] === 'cat-file' ? output : output.trimEnd();
};
const dir = 'infra/environments/dev/';
export const targets = {
  api: { file: dir + 'release.json', branch: 'automation/promote-dev', chart: 'infra/chart' },
  web: { file: dir + 'web-release.json', branch: 'automation/promote-web', chart: 'infra/web' },
};

export function validateBase(target, revision, base, read = git) {
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.match(base, /^[0-9a-f]{40}$/);
  read('merge-base', '--is-ancestor', revision, base);
  // A peer may have won the promotion lock after both builds started.
  const peer = targets[target === 'web' ? 'api' : 'web'].file;
  const changes = read('diff', '--no-renames', '--name-only', '-z', revision, base);
  assert.ok(!changes || changes === peer + '\0', 'Stale build. Publish the latest main.');
}

export function validatePR(pr, { target, revision, digest, base, head, repo }, read = git) {
  assert.ok(Object.hasOwn(targets, target));
  const { file, branch } = targets[target];
  assert.match(head, /^[0-9a-f]{40}$/);
  assert.match(digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(pr.user.login, 'github-actions[bot]');
  assert.equal(pr.state, 'open');
  assert.equal(pr.draft, false);
  assert.equal(pr.base.repo.full_name, repo);
  assert.equal(pr.head.repo.full_name, repo);
  assert.equal(pr.base.ref, 'main');
  assert.equal(pr.head.ref, branch);
  assert.equal(pr.head.sha, head);
  assert.equal(pr.base.sha, base);
  validateBase(target, revision, base, read);
  assert.equal(read('show', '-s', '--format=%P', head), base);
  assert.equal(read('diff', '--no-renames', '--name-only', '-z', base, head), file + '\0');
  assert.match(read('ls-tree', head, '--', file), /^100644 blob /);
  const expected = JSON.stringify({ revision, digest }, null, 2) + '\n';
  assert.equal(read('cat-file', 'blob', head + ':' + file), expected);
}

async function promote() {
  const {
    TARGET: target,
    GITHUB_SHA: revision,
    DIGEST: digest,
    PR,
    HEAD_SHA: head,
    GITHUB_REPOSITORY: repo,
  } = process.env;
  assert.match(PR, /^[1-9][0-9]*$/);
  assert.match(head, /^[0-9a-f]{40}$/);
  const base = git('rev-parse', 'HEAD');
  const api = (endpoint, ...args) =>
    JSON.parse(
      run('gh', [
        'api',
        'repos/' + repo + '/' + endpoint,
        '-H',
        'X-GitHub-Api-Version: 2026-03-10',
        ...args,
      ]),
    );
  const check = () =>
    validatePR(api('pulls/' + PR), { target, revision, digest, base, head, repo });
  git('fetch', '--no-tags', 'origin', head);
  check();
  const { workflow_run_id: id } = api(
    'actions/workflows/dev-promotion.yml/dispatches',
    '-f',
    'ref=' + targets[target].branch,
    '-f',
    'inputs[pr]=' + PR,
    '-f',
    'inputs[head]=' + head,
  );
  assert.ok(Number.isSafeInteger(id));
  console.log('Validation run', id);
  for (let attempt = 0; attempt < 60; attempt++) {
    await delay(5000);
    const result = api('actions/runs/' + id);
    assert.equal(result.head_sha, head);
    if (result.status !== 'completed') continue;
    assert.equal(result.conclusion, 'success');
    const jobs = api('actions/runs/' + id + '/jobs').jobs;
    for (const name of ['verify', 'offline'])
      assert.ok(jobs.some((j) => j.name === name && j.conclusion === 'success'));
    check();
    const merged = api(
      'pulls/' + PR + '/merge',
      '-X',
      'PUT',
      '-f',
      'sha=' + head,
      '-f',
      'merge_method=merge',
    );
    assert.equal(merged.merged, true);
    console.log('Promoted', target, merged.sha);
    return;
  }
  throw Error('Dev checks timed out. Inspect the PR before retrying.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === 'base')
    validateBase(process.env.TARGET, process.env.GITHUB_SHA, git('rev-parse', 'HEAD'));
  else if (process.argv[2] === 'check') {
    const {
      GITHUB_SHA: head,
      GITHUB_REPOSITORY: repo,
      EXPECTED_HEAD,
      GITHUB_OUTPUT,
      GITHUB_EVENT_PATH,
    } = process.env;
    assert.equal(head, EXPECTED_HEAD);
    const pr = JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8')).pull_request;
    const target = pr.head.ref === targets.web.branch ? 'web' : 'api';
    const { file, chart } = targets[target];
    const { revision, digest } = JSON.parse(readFileSync(file, 'utf8'));
    const base = git('rev-parse', 'origin/main');
    validatePR(pr, { target, revision, digest, head, base, repo });
    appendFileSync(GITHUB_OUTPUT, 'chart=' + chart + '\ndigest=' + digest + '\n');
  } else await promote();
}
