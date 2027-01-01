// Run privileged steps only from a reviewed main checkout. Never execute PR files.
import { readFileSync, appendFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { addedRequirements, checkCompatibility } from './dev-compatibility.mjs';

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
  // A rollback can restore the original bytes. A pre-rollback build must
  // still yield, even if the endpoint diff is empty.
  const intervening = read(
    'log',
    '--first-parent',
    '-1',
    '--format=%H',
    revision + '..' + base,
    '--',
    '.',
    ...peers.map((path) => ':(exclude)' + path),
  );
  assert.ok(
    !intervening &&
      (!changes ||
        (changes.endsWith('\0') &&
          changes
            .slice(0, -1)
            .split('\0')
            .every((path) => peers.includes(path)))),
    'Stale build. Publish the latest main.',
  );
}

export function validatePR(pr, expected, read = git) {
  assert.equal(pr.state, 'open');
  validateProposal(pr, expected, read);
}

function validateProposal(pr, { target, revision, digest, base, head, repo, bot }, read = git) {
  assert.ok(Object.hasOwn(targets, target));
  const { file, branch } = targets[target];
  assert.match(head, /^[0-9a-f]{40}$/);
  assert.match(digest, /^sha256:[0-9a-f]{64}$/);
  assert.match(bot, /^[a-z0-9-]+\[bot\]$/);
  // A PR opened by the previous publisher keeps its original author on synchronize.
  assert.ok([bot, 'github-actions[bot]'].includes(pr.user.login));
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

// Use the HTTP status, never a string in a GitHub error body, to decide whether to retry.
async function github(endpoint, body) {
  const { GITHUB_REPOSITORY, GH_TOKEN } = process.env;
  const response = await globalThis.fetch(
    'https://api.github.com/repos/' + GITHUB_REPOSITORY + '/' + endpoint,
    {
      method: body ? 'PUT' : 'GET',
      headers: {
        Authorization: 'Bearer ' + GH_TOKEN,
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2026-03-10',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(30000),
    },
  );
  if (!response.ok)
    throw Object.assign(Error(endpoint + ' returned HTTP ' + response.status), {
      status: response.status,
    });
  return response.json();
}

export async function mergePromotion(expected, api = github, read = git, wait = delay) {
  const { number, head, base, repo, bot } = expected;
  const path = 'pulls/' + number;
  const inspect = async () => {
    const pr = await api(path);
    assert.equal(pr.number, number);
    validateProposal(pr, expected, read);
    if (pr.merged === false) {
      assert.equal(pr.state, 'open');
      return null;
    }
    // An open PR can have a synthetic merge SHA. Only a recorded merge with
    // both expected parents and the exact release tree can recover a lost reply.
    assert.equal(pr.merged, true);
    assert.equal(pr.state, 'closed');
    assert.match(pr.merge_commit_sha, /^[0-9a-f]{40}$/);
    const commit = await api('git/commits/' + pr.merge_commit_sha);
    assert.equal(commit.sha, pr.merge_commit_sha);
    assert.deepEqual(
      commit.parents.map((p) => p.sha),
      [base, head],
    );
    assert.equal(commit.tree.sha, read('rev-parse', head + '^{tree}'));
    return commit.sha;
  };

  let polls = 0;
  for (const backoff of [1000, 2000, 4000, null]) {
    let writing = false;
    try {
      const existing = await inspect();
      if (existing) return existing;
      // Share the original polling budget across attempts. Recheck the App
      // run and the live proposal before every write, including retries.
      while (polls < 60) {
        polls++;
        const { workflow_runs: runs } = await api(
          'actions/workflows/dev-promotion.yml/runs?event=pull_request&head_sha=' + head,
        );
        const result = matchingRun(runs, { head, repo, bot });
        if (!result || result.status !== 'completed') {
          await wait(5000);
          continue;
        }
        assert.equal(result.conclusion, 'success');
        const { jobs } = await api('actions/runs/' + result.id + '/jobs');
        for (const name of ['verify', 'offline', 'bazel-gate'])
          assert.ok(jobs.some((j) => j.name === name && j.conclusion === 'success'));
        const concurrent = await inspect();
        if (concurrent) return concurrent;
        // Check expiry again after CI, including every retry after a lost response.
        expected.beforeMerge?.();
        writing = true;
        const merged = await api(path + '/merge', { sha: head, merge_method: 'merge' });
        writing = false;
        assert.equal(merged.merged, true);
        assert.match(merged.sha, /^[0-9a-f]{40}$/);
        return merged.sha;
      }
      throw Error('Dev checks timed out. Inspect the PR before retrying.');
    } catch (error) {
      if (backoff === null || ![502, 503, 504].includes(error.status)) {
        // A timeout or truncated success body may also hide a completed PUT.
        // Reconcile once without issuing another write.
        if (writing && (!error.status || error.status >= 500)) {
          const recovered = await inspect();
          if (recovered) return recovered;
        }
        throw error;
      }
      console.warn(`PR #${number} returned HTTP ${error.status}. Rechecking in ${backoff} ms.`);
      await wait(backoff);
    }
  }
}

export function usesObserver(target, mode) {
  if (target === 'api') return false;
  assert.ok(portals.includes(target));
  assert.ok(['all', 'patient', 'manual'].includes(mode), 'Unknown Dev release gate');
  return mode === 'all' || mode === target;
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
  git('fetch', '--no-tags', 'origin', head);
  const guard =
    process.env.GATED === 'true'
      ? (await import('./release-hosted.mjs')).guard(base)
      : undefined;
  const sha = await mergePromotion({
    beforeMerge:
      guard ??
      (() =>
        checkCompatibility({
          target,
          revision,
          base,
          targets,
          git,
          publishing: true,
          confirmation: process.env.API_READY,
        })),
    target,
    revision,
    digest,
    base,
    head,
    repo,
    bot,
    number: Number(PR),
  });
  appendFileSync(process.env.GITHUB_OUTPUT, 'merged=true\n');
  console.log('Promoted', target, sha);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === 'candidate') {
    const {
      TARGET: target,
      GITHUB_SHA: revision,
      API_READY,
      GITHUB_OUTPUT,
      GITHUB_STEP_SUMMARY,
    } = process.env;
    const added =
      target === 'api'
        ? []
        : addedRequirements({ target, revision, base: revision, targets, git });
    const gated = usesObserver(target, process.env.RELEASE_GATE ?? 'manual');
    appendFileSync(GITHUB_OUTPUT, 'gated=' + gated + '\n');
    const held = !gated && added.length > 0 && !API_READY;
    if (held) {
      const note =
        target +
        ' image published but held for ' +
        added.length +
        ' new API requirements. After private verification run pnpm dev:release --api-ready and dispatch this portal on current main.';
      appendFileSync(GITHUB_STEP_SUMMARY, note + '\n');
      console.warn('::warning::' + note);
    }
    // Eligibility only admits the proposal to the queue. The locked job reads fresh main.
    appendFileSync(GITHUB_OUTPUT, 'eligible=' + !held + '\n');
  } else if (process.argv[2] === 'base') {
    const { TARGET: target, GITHUB_SHA: revision, API_READY: confirmation } = process.env;
    const base = git('rev-parse', 'HEAD');
    validateBase(target, revision, base);
    if (process.env.GATED === 'true') {
      const { peerOnly, guard } = await import('./release-hosted.mjs');
      if (process.env.ADMITTED_BASE !== base) {
        peerOnly(target, process.env.ADMITTED_BASE, base);
        assert.notEqual(process.env.FINAL_ATTEMPT, 'true', 'Peer admission budget exhausted');
        appendFileSync(process.env.GITHUB_OUTPUT, 'retry=true\n');
      } else guard(base);
    } else
      checkCompatibility({
        target,
        revision,
        base,
        targets,
        git,
        publishing: true,
        confirmation,
      });
  } else if (process.argv[2] === 'check') {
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
    checkCompatibility({ target, revision, base, targets, git });
    appendFileSync(
      GITHUB_OUTPUT,
      'target=' + target + '\nchart=' + chart + '\ndigest=' + digest + '\n',
    );
  } else await promote();
}
