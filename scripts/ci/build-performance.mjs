// A bounded, replayable view of GitHub metadata. Never ingest logs or PR artifacts.
import { appendFileSync, writeFileSync } from 'node:fs';
import { history, jobsOf, percentiles, runOf } from './timings.mjs';

const repo = 'GeekEast/nestjs-101';
const actions = 'https://github.com/' + repo + '/actions/runs/';
const platforms = {
  Linux: {
    name: 'bazel (ubuntu-latest)',
    steps: {
      'Action restore': 'Restore Bazel actions from main',
      'Download restore': 'Restore pinned Bazel downloads',
      'Build and test': 'Build and test from a clean checkout',
      'Images and smoke': 'Exercise the release entry points without registry credentials',
      'Offline rerun': 'Compile and test again with networking blocked by the kernel',
    },
  },
  Windows: {
    name: 'bazel (windows-latest)',
    steps: {
      'Download restore': 'Restore pinned Bazel downloads',
      Fetch: 'Fetch Windows test dependencies',
      'Build and test': 'Compile and test Windows from downloaded dependencies',
    },
  },
};

function eligible(r) {
  return (
    r.path === '.github/workflows/bazel.yml' &&
    r.head_repository?.full_name === repo &&
    (r.event === 'pull_request' || (r.event === 'push' && r.head_branch === 'main')) &&
    r.run_attempt === 1 &&
    Number.isSafeInteger(r.id) &&
    r.id > 0 &&
    /^[a-f0-9]{40}$/.test(r.head_sha) &&
    Number.isFinite(Date.parse(r.created_at))
  );
}

function sample(run, jobs, os) {
  const spec = platforms[os];
  const matches = jobs.filter((j) => j.name === spec.name);
  const [j] = matches;
  if (
    matches.length !== 1 ||
    !Number.isSafeInteger(j.id) ||
    j.id <= 0 ||
    j.run_attempt !== 1 ||
    j.head_sha !== run.head_sha ||
    j.conclusion !== 'success' ||
    !Array.isArray(j.steps)
  )
    return null;
  const from = Date.parse(j.started_at),
    to = Date.parse(j.completed_at);
  if (!(from >= Date.parse(run.created_at) && to > from)) return null;
  const seconds = { Job: (to - from) / 1000 };
  let previousEnd = from;
  for (const [key, name] of Object.entries(spec.steps)) {
    const candidates = j.steps.filter((s) => s.name === name);
    const [s] = candidates;
    if (candidates.length !== 1 || s.conclusion !== 'success') return null;
    const a = Date.parse(s.started_at),
      b = Date.parse(s.completed_at);
    if (!(a >= previousEnd && b >= a && b <= to)) return null;
    seconds[key] = (b - a) / 1000;
    previousEnd = b;
  }
  const labels = j.steps.filter(
    (s) => s.name?.startsWith('Set up Node ·') && s.conclusion === 'success',
  );
  const match =
    labels.length === 1 &&
    /^Set up Node · (on demand · downloads (?:hit|miss) · actions (off|exact|fallback|miss))$/.exec(
      labels[0].name,
    );
  const cache = match && (os === 'Windows') === (match[2] === 'off') ? match[1] : null;
  return { job: j.id, cache, seconds };
}

// Most recent first. Do not let the three samples under review inflate their reference.
export function assess(values) {
  const reference = values.slice(3, 23);
  const stats = percentiles(reference);
  const result = { current: values[0], recent: values.slice(1, 3), ...stats };
  if (stats.n < 8) return { ...result, state: 'learning' };
  const mad = percentiles(reference.map((n) => Math.abs(n - stats.p50))).p50;
  const limit = stats.p50 + Math.max(10, stats.p50 * 0.25, 3 * mad);
  let state = 'normal';
  if (values[0] >= limit)
    state = values.slice(1, 3).some((v) => v >= limit) ? 'regression' : 'watch';
  return { ...result, limit, state };
}

function compare(rows, os) {
  const latest = rows[0][os];
  if (!latest) return null;
  if (!latest.cache) return { previous: 0, metrics: {} };
  const peers = rows.filter((r) => r[os]?.cache === latest.cache);
  const metrics = {};
  for (const key of Object.keys(latest.seconds))
    metrics[key] = assess(peers.map((r) => r[os].seconds[key]));
  return { previous: peers.length - 1, metrics };
}

export async function snapshot(current, prior, load = jobsOf) {
  if (
    !eligible(current) ||
    !(
      current.conclusion === 'success' ||
      (current.status === 'in_progress' && current.conclusion === null)
    )
  )
    throw Error('Expected a first-attempt Bazel PR or main run');
  // A replay must not benefit from a concurrent build that finished later.
  const candidates = prior
    .filter(
      (r) =>
        eligible(r) &&
        r.event === current.event &&
        r.conclusion === 'success' &&
        Date.parse(r.updated_at) <= Date.parse(current.created_at) &&
        Date.parse(r.created_at) < Date.parse(current.created_at),
    )
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
  const seen = new Set(),
    rows = [];
  for (const r of [current, ...candidates]) {
    if (seen.has(r.head_sha)) continue;
    seen.add(r.head_sha);
    const jobs = await load(r);
    const row = { id: r.id, head: r.head_sha, created: r.created_at };
    for (const os of Object.keys(platforms)) row[os] = sample(r, jobs, os);
    rows.push(row);
    if (rows.length === 31) break;
  }
  return {
    version: 1,
    event: current.event,
    history: rows,
    platforms: Object.fromEntries(Object.keys(platforms).map((os) => [os, compare(rows, os)])),
  };
}

function link(row, os) {
  const job = row[os]?.job;
  return '[' + row.id + '](' + actions + row.id + (job ? '/job/' + job : '') + ')';
}

export function render(report) {
  const [latest, ...older] = report.history;
  const lines = [
    '## Bazel performance · ' + report.event,
    '',
    'Seconds on the runner. A warning needs a slow current build and at least one slow peer in the previous two. The reference excludes these three and needs eight earlier builds.',
    '',
  ];
  for (const [os, result] of Object.entries(report.platforms)) {
    const sample = latest[os];
    lines.push('### ' + os + ' · ' + link(latest, os), '');
    if (!sample) lines.push('Missing or inconsistent job evidence.', '');
    else if (!sample.cache) lines.push('Cache policy unknown. History only.', '');
    else {
      lines.push(
        sample.cache + ' · ' + result.previous + ' comparable earlier builds.',
        '',
        '| Phase | Now | Previous two | Reference N | P50 | P95 | Alert at | Signal |',
        '|---|---:|---:|---:|---:|---:|---:|---|',
      );
      for (const [name, m] of Object.entries(result.metrics))
        lines.push(
          '| ' +
            [
              name,
              m.current,
              m.recent.join(', ') || '-',
              m.n,
              m.p50 ?? '-',
              m.p95 ?? '-',
              m.limit ?? '-',
              m.state,
            ].join(' | ') +
            ' |',
        );
      lines.push('');
    }
    lines.push(
      '<details><summary>History by revision</summary>',
      '',
      '| Run | Head | Job (s) | Archive policy |',
      '|---|---|---:|---|',
    );
    for (const row of [latest, ...older]) {
      const v = row[os];
      lines.push(
        '| ' +
          [
            link(row, os),
            row.head.slice(0, 7),
            v?.seconds.Job ?? '-',
            v ? (v.cache ?? 'unlabelled') : 'missing',
          ].join(' | ') +
          ' |',
      );
    }
    lines.push('', '</details>', '');
  }
  return lines.join('\n');
}

export function warnings(report) {
  const messages = [];
  for (const [os, result] of Object.entries(report.platforms)) {
    if (!result || !Object.keys(result.metrics).length) {
      messages.push(os + ' has incomplete build or cache evidence. No comparison.');
      continue;
    }
    for (const [name, m] of Object.entries(result.metrics))
      if (m.state === 'regression')
        messages.push(
          `${os} ${name} took ${m.current}s against a ${m.p50}s median. Check the Bazel performance report.`,
        );
  }
  return messages;
}

if (import.meta.main) {
  const run = await runOf(Number(process.argv[2]));
  const report = await snapshot(run, await history('bazel', run.event === 'pull_request'));
  const markdown = render(report);
  if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(report, null, 2) + '\n');
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  else console.log(markdown);
  for (const message of warnings(report)) console.log('::warning::' + message);
}
