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
import { portals } from '../ci/components.mjs';
const dir = 'infra/environments/dev/';
export const targets = {
  ...Object.fromEntries(
    portals.map((name) => [
      name,
      {
        file: dir + name + '-release.json',
        branch: 'automation/promote-' + name,
        chart: 'infra/web',
      },
    ]),
  ),
  api: { file: dir + 'release.json', branch: 'automation/promote-dev', chart: 'infra/chart' },
  web: { file: dir + 'web-release.json', branch: 'automation/promote-web', chart: 'infra/web' },
};

export function validateBase(target, revision, base, read = git) {
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.match(base, /^[0-9a-f]{40}$/);
  read('merge-base', '--is-ancestor', revision, base);
  // A peer may have won the promotion lock after both builds started.
  assert.ok(Object.hasOwn(targets, target));
  const peers = Object.entries(targets)
    .filter(([k]) => k !== target)
    .map(([, v]) => v.file);
  const changes = read('diff', '--no-renames', '--name-only', '-z', revision, base);
  assert.ok(
    !changes ||
      (changes.endsWith('\0') &&
        changes
          .slice(0, -1)
          .split('\0')
          .every((path) => peers.includes(path))),
    'Stale build. Publish the latest main.',
  );
}

export function validatePR(
  pr,
  { target, revision, digest, base, head, repo, bot },
  read = git,
) {
  assert.ok(Object.hasOwn(targets, target));
  const { file, branch } = targets[target];
  assert.match(head, /^[0-9a-f]{40}$/);
  assert.match(digest, /^sha256:[0-9a-f]{64}$/);
  assert.match(bot, /^[a-z0-9-]+\[bot\]$/);
  // A PR opened by the previous publisher keeps its original author on synchronize.
  assert.ok([bot, 'github-actions[bot]'].includes(pr.user.login));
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

export function matchingRun(runs, { head, repo, bot }) {
  return runs.find(
    (r) =>
      r.head_sha === head &&
      r.event === 'pull_request' &&
      r.head_repository?.full_name === repo &&
      r.actor?.login === bot,
  );
}

async function promote() {
  const {
    TARGET: target,
    PROMOTION_BOT: bot,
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
    validatePR(api('pulls/' + PR), { target, revision, digest, base, head, repo, bot });
  git('fetch', '--no-tags', 'origin', head);
  check();
  for (let attempt = 0; attempt < 60; attempt++) {
    await delay(5000);
    const { workflow_runs: runs } = api(
      'actions/workflows/dev-promotion.yml/runs?event=pull_request&head_sha=' + head,
    );
    const result = matchingRun(runs, { head, repo, bot });
    if (!result || result.status !== 'completed') continue;
    assert.equal(result.conclusion, 'success');
    const jobs = api('actions/runs/' + result.id + '/jobs').jobs;
    for (const name of ['verify', 'offline', 'bazel-gate'])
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
    appendFileSync(process.env.GITHUB_OUTPUT, 'merged=true\n');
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
      GITHUB_REPOSITORY: repo,
      PROMOTION_BOT: bot,
      GITHUB_OUTPUT,
      GITHUB_EVENT_PATH,
    } = process.env;
    const { pull_request: pr, sender } = JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8'));
    const head = git('rev-parse', 'HEAD');
    const base = git('rev-parse', 'origin/main');
    assert.equal(pr.head.sha, head);
    assert.equal(pr.base.ref, 'main');
    assert.equal(pr.base.sha, base);
    const changes = git('diff', '--no-renames', '--name-only', '-z', base, head);
    const target = Object.keys(targets).find((k) => changes === targets[k].file + '\0');
    assert.ok(target, 'Expected one known Dev release file');
    const { file, chart } = targets[target];
    assert.equal(changes, file + '\0');
    const { revision, digest } = JSON.parse(readFileSync(file, 'utf8'));
    if (sender.login === bot) {
      validatePR(pr, { target, revision, digest, head, base, repo, bot });
    } else {
      // Manual single-file rollbacks can only restore a pair previously on main.
      assert.match(digest, /^sha256:[0-9a-f]{64}$/);
      assert.match(revision, /^[0-9a-f]{40}$/);
      git('merge-base', '--is-ancestor', revision, base);
      const entry = git('ls-tree', head, '--', file);
      assert.match(entry, /^100644 blob /);
      const history = git('log', '--first-parent', '--format=%H', base, '--', file).split('\n');
      assert.ok(
        history.some((sha) => git('ls-tree', sha, '--', file) === entry),
        'Use a previously promoted release',
      );
    }
    appendFileSync(
      GITHUB_OUTPUT,
      'target=' + target + '\nchart=' + chart + '\ndigest=' + digest + '\n',
    );
  } else await promote();
}
