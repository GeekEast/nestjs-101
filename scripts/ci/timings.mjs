// Read GitHub metadata only. Never download logs, build artifacts or PR files.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

const repository = 'GeekEast/nestjs-101';
const run = promisify(execFile);
async function github(path) {
  const { stdout } = await run('gh', ['api', 'repos/' + repository + '/actions/' + path], {
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

const ms = Date.parse;
const seconds = (a, b) => (ms(b) - ms(a)) / 1000;
const success = (job) => job.conclusion === 'success';
const elapsed = (job) => seconds(job.started_at, job.completed_at);
const job = (jobs, name) => jobs.find((j) => j.name === name && success(j));
const step = (j, name) => j?.steps?.find((s) => s.name === name && success(s));

export function percentiles(values) {
  const sorted = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  const rank = (q) => sorted[Math.ceil(q * sorted.length) - 1] ?? null;
  return { n: sorted.length, p50: rank(0.5), p95: sorted.length >= 20 ? rank(0.95) : null };
}

// A later edit can trigger verify alone. Match the three workflows by head and
// event time. A new review of the same head must not overweight that commit.
export function cohorts(sets) {
  const seen = new Set();
  const groups = [];
  for (const run of sets[0]) {
    if (seen.has(run.head_sha)) continue;
    const group = [
      run,
      ...sets
        .slice(1)
        .map((runs) =>
          runs.find(
            (r) =>
              r.head_sha === run.head_sha &&
              Math.abs(seconds(run.created_at, r.created_at)) <= 10 &&
              r.head_branch === run.head_branch,
          ),
        ),
    ];
    if (!group.every((r) => r && r.run_attempt === 1 && success(r))) continue;
    seen.add(run.head_sha);
    groups.push(group);
  }
  return groups;
}

export function measurePR(runs, jobs) {
  const win = job(jobs, 'bazel (windows-latest)');
  const linux = job(jobs, 'bazel (ubuntu-latest)');
  const cluster = job(jobs, 'cluster') ?? job(jobs, 'offline');
  const kind = step(
    cluster,
    'Start private preview and exercise booking, upgrade and recovery',
  );
  const verify = job(jobs, 'verify');
  const gate = job(jobs, 'bazel-gate');
  const offline = job(jobs, 'offline');
  if (!win || !linux || !kind || !verify || !gate || !offline) return;
  const start = Math.min(...runs.map((r) => ms(r.created_at)));
  const finish = Math.max(...[verify, gate, offline].map((j) => ms(j.completed_at)));
  return {
    'PR required checks': (finish - start) / 1000,
    'Windows job': elapsed(win),
    'Linux job': elapsed(linux),
    'Kind rehearsal': elapsed(kind),
    'Cloud preflight': seconds(runs[0].created_at, offline.completed_at),
  };
}

export function measurePush(workflow, jobs, web) {
  const prefix = web ? 'web / ' : '';
  const publish = job(jobs, prefix + 'publish');
  const propose = job(jobs, prefix + 'propose');
  const build = step(publish, 'Build once from the reviewed commit');
  const merge = step(propose, 'Validate and merge the exact promotion');
  if (!build || !merge) return;
  return {
    'Image build': elapsed(build),
    'Push to promotion step': seconds(workflow.created_at, merge.completed_at),
  };
}

async function history(workflow, pr = false) {
  const query = pr ? 'event=pull_request' : 'event=push&branch=main';
  const { workflow_runs: runs } = await github(
    'workflows/' + workflow + '.yml/runs?per_page=60&' + query,
  );
  return runs;
}
async function jobsOf({ id }) {
  if (!Number.isSafeInteger(id)) throw Error('Invalid run');
  return (await github('runs/' + id + '/jobs?per_page=100')).jobs;
}

export function policy(jobs) {
  if (jobs.some((j) => step(j, 'Restore pinned Bazel downloads')))
    return 'Bazel with download cache';
  if (job(jobs, 'bazel-gate') || jobs.some((j) => step(j, 'Install the verified launcher')))
    return 'Bazel before download cache';
  return 'Earlier publisher';
}

async function collect(groups, measure) {
  const records = [];
  // Bound API cost, including short documentation jobs and unsuccessful attempts.
  for (const runs of groups.slice(0, 30)) {
    const jobs = (await Promise.all(runs.map(jobsOf))).flat();
    const stats = measure(runs, jobs);
    if (stats) records.push({ id: runs[0].id, stats, policy: policy(jobs) });
    if (records.length === 20) break;
  }
  return records;
}

export function table(title, records) {
  if (records.some((r) => r.policy)) {
    return Object.entries(Object.groupBy(records, (r) => r.policy))
      .map(([name, group]) =>
        table(
          title + ' · ' + name,
          group.map(({ id, stats }) => ({ id, stats })),
        ),
      )
      .join('\n');
  }
  const lines = [
    '### ' + title,
    '',
    '| Metric | N | Latest (s) | P50 (s) | P95 (s) |',
    '|:---|---:|---:|---:|---:|',
  ];
  if (!records.length) return '### ' + title + '\n\nNo comparable runs yet.\n';
  for (const name of Object.keys(records[0].stats)) {
    const { n, p50, p95 } = percentiles(records.map((r) => r.stats[name]));
    lines.push(
      '| ' + [name, n, records[0].stats[name], p50 ?? '-', p95 ?? '-'].join(' | ') + ' |',
    );
  }
  const link = (id) =>
    '[' + id + '](https://github.com/' + repository + '/actions/runs/' + id + ')';
  lines.push('', 'Samples, newest first', '', records.map((r) => link(r.id)).join(' · '), '');
  return lines.join('\n');
}

async function report() {
  const requests = await Promise.all(['cloud', 'bazel', 'verify'].map((w) => history(w, true)));
  console.log('## CareFlow build times\n');
  console.log(
    'Up to 20 distinct successful revisions per series, separated by build policy, first attempts only. Nearest-rank percentiles. P95 needs 20 samples. PR links open Cloud preflight. Promotion ends at the merge step. Cluster health is measured separately.\n',
  );
  console.log(
    table(
      'Pull requests with a rehearsal and both platforms',
      await collect(cohorts(requests), measurePR),
    ),
  );
  for (const web of [false, true]) {
    const runs = await history(web ? 'publish-web' : 'publish-cloud');
    console.log(
      table(
        web ? 'Web releases' : 'API releases',
        await collect(cohorts([runs]), ([r], j) => measurePush(r, j, web)),
      ),
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await report();
