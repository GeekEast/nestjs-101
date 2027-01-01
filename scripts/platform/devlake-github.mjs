// Host-only, one bounded snapshot. No GitHub credentials or free text enter Compose.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { compare, snapshot, splitComponents } from '../ci/components.mjs';
import { git, targets } from './dev-pins.mjs';
import { history, jobsOf } from '../ci/timings.mjs';

const repository = 'GeekEast/nestjs-101';
const sha = /^[a-f0-9]{40}$/;
const workflows = { verify: 'Verify', bazel: 'Bazel', cloud: 'Preflight' };
const builds = { Linux: 'bazel (ubuntu-latest)', Windows: 'bazel (windows-latest)' };

function display(name) {
  return name === 'api' ? 'API' : name[0].toUpperCase() + name.slice(1);
}

export function affected(current, parent) {
  const names = [];
  for (const name of Object.keys(splitComponents)) {
    const { state } = compare(current[name], parent[name]);
    if (state === 'unknown' || state === 'none') return 'Unknown';
    if (state === 'changed') names.push(display(name));
  }
  return names.join(', ') || 'No image change';
}

export function pinOnly(diff) {
  const entry = Object.entries(targets).find(([, target]) => diff === target.file + '\0');
  return entry ? 'Dev pin · ' + display(entry[0]) : undefined;
}

function localImpact() {
  const cache = new Map();
  function inspect(id) {
    if (!cache.has(id))
      cache.set(id, snapshot(id, undefined, undefined, undefined, splitComponents));
    return cache.get(id);
  }
  return (merge) => {
    let parent;
    try {
      parent = execFileSync('git', ['rev-parse', '--verify', merge + '^1'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      return 'Unknown';
    }
    const diff = git('diff', '--name-only', '--no-renames', '-z', parent, merge);
    return pinOnly(diff) ?? affected(inspect(merge), inspect(parent));
  };
}

export function pullRequests(rows, impact = localImpact()) {
  return rows
    .filter((p) => p.merged_at)
    .map((p) => {
      assert.ok(Number.isSafeInteger(p.number) && p.number > 0);
      assert.match(p.head.sha, sha);
      assert.match(p.merge_commit_sha, sha);
      assert.ok(Date.parse(p.merged_at) >= Date.parse(p.created_at));
      return {
        id: 'pr-' + p.number,
        pullRequestKey: p.number,
        displayTitle: 'PR #' + p.number,
        url: 'https://github.com/' + repository + '/pull/' + p.number,
        status: 'MERGED',
        createdDate: new Date(p.created_at).toISOString(),
        mergedDate: new Date(p.merged_at).toISOString(),
        headCommitSha: p.head.sha,
        mergeCommitSha: p.merge_commit_sha,
        component: impact(p.merge_commit_sha),
      };
    });
}

function link(run, pulls) {
  const references = run.pull_requests ?? [];
  const candidates = pulls.filter(
    (p) =>
      p.headCommitSha === run.head_sha &&
      Date.parse(p.createdDate) <= Date.parse(run.created_at) &&
      Date.parse(run.created_at) <= Date.parse(p.mergedDate) &&
      (!references.length || references.some((r) => r.number === p.pullRequestKey)),
  );
  return candidates.length === 1 ? candidates[0].pullRequestKey : null;
}

function observation(series, run, pr, job) {
  const isBuild = Object.hasOwn(builds, series);
  const item = isBuild ? job : run;
  const start = isBuild ? job?.started_at : run.created_at;
  const end = isBuild ? job?.completed_at : run.updated_at;
  const elapsed = (Date.parse(end) - Date.parse(start)) / 1000;
  let outcome = item?.conclusion;
  if (run.run_attempt !== 1 || (job && job.run_attempt !== 1)) outcome = 'retry';
  else if (!['success', 'failure', 'cancelled', 'skipped'].includes(outcome)) outcome = 'other';
  const seconds = ['success', 'failure'].includes(outcome) && elapsed >= 0 ? elapsed : null;
  return {
    series,
    id: run.id,
    head: run.head_sha,
    pr,
    created: Date.parse(run.created_at),
    outcome,
    seconds,
  };
}

export async function observations(pulls, sets, jobs = jobsOf) {
  const rows = [];
  for (const [workflow, label] of Object.entries(workflows)) {
    const seen = new Set();
    for (const run of sets[workflow]) {
      assert.ok(
        Number.isSafeInteger(run.id) &&
          run.id > 0 &&
          Number.isFinite(Date.parse(run.created_at)),
      );
      assert.match(run.head_sha, sha);
      if (seen.has(run.id)) continue;
      seen.add(run.id);
      const pr = link(run, pulls);
      rows.push(observation(label, run, pr));
      // A successful workflow can skip both builds. Query the actual matrix jobs.
      if (workflow === 'bazel' && seen.size <= 20) {
        const list = run.run_attempt === 1 ? await jobs(run) : [];
        for (const [platform, name] of Object.entries(builds)) {
          rows.push(
            observation(
              platform,
              run,
              pr,
              list.find((j) => j.name === name),
            ),
          );
        }
      }
    }
  }
  return rows;
}

export async function collectHistory() {
  const data = execFileSync(
    'gh',
    [
      'api',
      'repos/' +
        repository +
        '/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=25',
      '--jq',
      '[.[]|{number,created_at,merged_at,head:{sha:.head.sha},merge_commit_sha}]',
    ],
    { encoding: 'utf8' },
  );
  const pulls = pullRequests(JSON.parse(data));
  assert.ok(pulls.length, 'No merged pull requests found');
  const sets = {};
  for (const workflow of Object.keys(workflows)) sets[workflow] = await history(workflow, true);
  const runs = await observations(pulls, sets);
  assert.ok(
    runs.some((r) => r.pr !== null),
    'No final PR heads matched',
  );
  return { pulls, runs };
}
