// Offline release replay or a read-only GitHub snapshot. Only the loopback Grafana viewer has a published port.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { collectHistory } from './devlake-github.mjs';
import { collectTraces } from './devlake-trace.mjs';
import { run, sandboxContext, selectedContext } from './developer.mjs';
import { percentiles } from '../ci/timings.mjs';

const [mode = 'up', target, ...extra] = process.argv.slice(2);
const secret = () => randomBytes(32).toString('hex');
const root = 'infra/local/devlake/';
const github = mode === 'github' || mode === 'github-test';
const persistent = mode === 'sync-test';
const trace = persistent || mode === 'trace' || mode === 'trace-test';
const lab = trace ? 'c' : github ? 'b' : 'a';
const project = mode === 'down' ? target : 'careflow-ef05' + lab + '-' + secret().slice(0, 12);
if (
  !['up', 'test', 'github', 'github-test', 'trace', 'trace-test', 'sync-test', 'down'].includes(
    mode,
  ) ||
  !/^careflow-ef05[abc]-[a-f0-9]{12}$/.test(project) ||
  (target && mode !== 'down' && (!trace || persistent)) ||
  extra.length
) {
  throw Error(
    'Usage: pnpm lab:devlake [up | test | github | github-test | trace [file] | trace-test [file] | sync-test | down <lab-project>]',
  );
}

const env = {
  ...process.env,
  LAB_DASHBOARD: trace ? '../../observe/trace.json' : github ? 'github.json' : 'dashboard.json',
  LAB_METRICS_PATH: persistent ? '/lab/engineering.json' : '/inactive/engineering.json',
  LAB_ADMIN: secret(),
  LAKE_PASSWORD: secret(),
  LAKE_SECRET: secret(),
  GRAFANA_PASSWORD: secret(),
  VIEW_PASSWORD: secret(),
};

function compose(args, input) {
  const run = spawnSync(
    'docker',
    ['compose', '-p', project, '-f', root + 'compose.yaml', ...args],
    {
      input,
      env,
      encoding: 'utf8',
      timeout: 480000,
    },
  );
  // Never report response bodies, Compose environment or generated webhook keys.
  if (run.status !== 0) {
    const hint = run.error?.code ?? run.stderr.trim().split('\n').at(-1);
    throw Error(
      'Compose ' +
        args[0] +
        ' failed for ' +
        project +
        ': ' +
        hint.replace(/postgres:\/\/\S+|[0-9a-f]{64}/gi, '[redacted]'),
    );
  }
  return run.stdout.trim();
}
const sql = (input) =>
  compose(
    [
      'exec',
      '-T',
      'postgres',
      'psql',
      '-XAtq',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'postgres',
      '-d',
      'lake',
    ],
    input,
  );

function post(path, data) {
  const raw = compose(
    [
      'exec',
      '-T',
      'devlake',
      'curl',
      '-fsS',
      '--max-time',
      '15',
      '-H',
      'Content-Type: application/json',
      '--data-binary',
      '@-',
      'http://127.0.0.1:8080/plugins/webhook/connections' + path,
    ],
    JSON.stringify(data),
  );
  const response = JSON.parse(raw);
  assert.notEqual(response.success, false);
  return response.data ?? response;
}

// Dev run 53093445311. Snapshot first observed active selectors, not exact traffic switch times.
const source = '9aa46201a149df7fafdeae799a7c62dad695db07';
const samples = [
  ['clinician', 'e34f0511bb2b4664427f8b4b888121c0315920fb', '05:20:13', '05:20:56', 43],
  ['support', '1ad651438d3158b9b0f5670d416bf1b48194a864', '05:22:38', '05:23:18', 40],
  ['patient', '5479db65a29ce6001c177138a18afc18415aa77f', '05:24:23', '05:25:03', 40],
];

function deliver(connection, [name, pin, start, finish], result = 'SUCCESS') {
  const startedDate = '2027-01-01T' + start + 'Z';
  const finishedDate = '2027-01-01T' + finish + 'Z';
  deployment(connection, name, pin, source, startedDate, finishedDate, result);
}

function deployment(connection, name, pin, commitSha, startedDate, finishedDate, result) {
  const repoUrl = 'https://github.com/GeekEast/nestjs-101';
  post('/' + connection + '/deployments', {
    id: ['dev', name, pin].join(':'),
    name,
    result,
    startedDate,
    finishedDate,
    environment: 'DEVELOPMENT',
    deploymentCommits: [{ repoUrl, commitSha, result, startedDate, finishedDate }],
  });
}

async function dashboardTables(uid, start) {
  const address = compose(['port', 'grafana', '3000']);
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  const url = 'http://' + address;
  async function get(path, data) {
    const response = await globalThis.fetch(url + path, {
      signal: globalThis.AbortSignal.timeout(15000),
      redirect: 'error',
      ...(data && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    });
    assert.equal(response.status, 200, path + ' returned ' + response.status);
    return response.json();
  }
  const { dashboard, meta } = await get('/api/dashboards/uid/' + uid);
  const tables = [];
  for (const panel of dashboard.panels) {
    const results = await get('/api/ds/query', {
      queries: [{ ...panel.targets[0], datasource: panel.datasource }],
      from: String(start ?? (Date.parse(dashboard.time.from) || Date.now() - 30 * 86400000)),
      to: String(Date.parse(dashboard.time.to) || Date.now()),
    });
    const result = results.results.A;
    assert.ok(!result.error, panel.title + ' query failed');
    if (panel.targets[0].format === 'time_series') {
      tables.push(
        result.frames.flatMap((f) =>
          f.data.values
            .slice(1)
            .flat()
            .filter((x) => x !== null),
        ),
      );
      continue;
    }
    const values = result.frames[0]?.data.values ?? [];
    tables.push((values[0] ?? []).map((_, i) => values.map((column) => column[i])));
  }
  return { url: url + meta.url + (start ? '?from=' + start + '&to=now' : ''), tables };
}

async function checkDashboard(expected = samples) {
  const {
    url,
    tables: [rows],
  } = await dashboardTables('careflow-devlake');
  assert.deepEqual(
    rows,
    expected.map(([name, pin, start, finish, seconds]) => [
      name[0].toUpperCase() + name.slice(1),
      source.slice(0, 8),
      pin.slice(0, 8),
      start,
      finish,
      seconds,
    ]),
  );
  return url;
}

function importPulls(pulls) {
  const { id } = post('', { name: 'github-history' });
  assert.ok(Number.isSafeInteger(id) && id > 0);
  // Redeliver a PR to exercise the connection-scoped webhook identity.
  for (const pull of [...pulls, pulls[0]]) {
    post('/' + id + '/pull_requests', { ...pull, baseRepoId: 'webhook:' + id });
  }
  assert.equal(sql('SELECT count(*) FROM pull_requests;'), String(pulls.length));
}

async function githubSnapshot({ pulls, runs }) {
  importPulls(pulls);
  const rows = runs.map(({ series, id, head, pr, created, outcome, seconds }) => {
    const row = [series, id, head, pr, created, outcome, seconds].join(',');
    assert.match(row, /^[a-zA-Z0-9,.]+$/);
    return row;
  });
  sql(
    [
      readFileSync(root + 'github.sql', 'utf8'),
      'COPY lab.observations FROM STDIN CSV;',
      ...rows,
      '\\.',
      '',
    ].join('\n'),
  );
  assert.equal(
    sql(
      "SELECT table_name FROM information_schema.role_table_grants WHERE grantee='report' AND privilege_type='SELECT' ORDER BY table_name;",
    ),
    'github_failures\ngithub_metrics\ngithub_pulls',
  );
  const {
    url,
    tables: [metrics, components, failures, merged],
  } = await dashboardTables('careflow-github');
  assert.equal(merged.length, pulls.length);
  for (const p of pulls) {
    const row = merged.find((r) => r[0] === p.pullRequestKey);
    assert.equal(row[2], p.headCommitSha.slice(0, 8));
    assert.equal(row[4], p.component);
    const results = ['Verify', 'Bazel', 'Preflight'].map((series) => {
      const latest = runs
        .filter((r) => r.series === series && r.pr === p.pullRequestKey)
        .sort((a, b) => b.created - a.created || b.id - a.id)[0];
      if (!latest) return null;
      return latest.outcome === 'success' && latest.seconds !== null
        ? latest.seconds + 's'
        : latest.outcome;
    });
    assert.deepEqual(row.slice(5), results);
  }
  assert.equal(failures.length, runs.filter((r) => r.outcome === 'failure').length);
  assert.equal(metrics.length, new Set(runs.map((r) => r.series)).size);
  for (const [
    series,
    total,
    passed,
    failed,
    rate,
    cancelled,
    skipped,
    retries,
    other,
    timed,
    p50,
    p95,
  ] of metrics) {
    const sample = runs.filter((r) => r.series === series);
    const counts = ['success', 'failure', 'cancelled', 'skipped', 'retry', 'other'].map(
      (label) => sample.filter((r) => r.outcome === label).length,
    );
    assert.deepEqual(
      [total, passed, failed, cancelled, skipped, retries, other],
      [sample.length, ...counts],
    );
    assert.equal(
      rate,
      passed + failed ? Math.round((10000 * failed) / (passed + failed)) / 100 : null,
    );
    assert.deepEqual(
      { n: timed, p50, p95 },
      percentiles(sample.filter((r) => r.outcome === 'success').map((r) => r.seconds)),
    );
  }
  assert.equal(components.length, 4);
  for (const [name, inputs, pins] of components) {
    assert.equal(inputs, pulls.filter((p) => p.component.split(', ').includes(name)).length);
    assert.equal(pins, pulls.filter((p) => p.component === 'Dev pin · ' + name).length);
  }
  console.log(
    'GitHub readback passed. Merged PRs: ' +
      merged.length +
      '. All three workflows matched: ' +
      merged.filter((r) => r.slice(5).every((v) => v !== null)).length,
  );
  console.log(
    'Series, total, pass, fail, fail %, cancelled, skipped, retry, other, timed, p50 s, p95 s',
  );
  metrics.forEach((row) => console.log(row.join(', ')));
  console.log('Component, image changes, Dev pins');
  components.forEach((row) => console.log(row.join(', ')));
  return url;
}

async function releaseSnapshot({ pulls, traces }) {
  importPulls(pulls);
  const connections = new Map();
  const rows = traces.map((t) => {
    if (t.healthyAt) {
      if (!connections.has(t.portal))
        connections.set(t.portal, post('', { name: t.portal }).id);
      const connection = connections.get(t.portal);
      assert.ok(Number.isSafeInteger(connection) && connection > 0);
      deployment(connection, t.portal, t.pin, t.source, t.selected, t.healthyAt, 'SUCCESS');
    }
    const row = [
      t.pin,
      t.portal,
      t.id,
      t.trigger,
      t.candidate,
      t.digest,
      t.attempts,
      t.dispatch,
      t.queue,
      t.build,
      t.push,
      t.gate,
      t.other,
      t.state,
      t.progress,
      t.analysis,
      t.source,
      t.migration,
      t.failedAt,
      ...['api', 'worker', 'relay', 'projection'].map((k) => t.ready?.[k]),
    ].join(',');
    assert.match(row, /^[a-zA-Z0-9,:.-]+$/);
    return row;
  });
  sql(
    [
      readFileSync(root + 'trace.sql', 'utf8'),
      'GRANT SELECT ON release_trace,release_monitor,release_recovery TO report;',
      'COPY lab.phases(pin,portal,run_id,trigger_kind,candidate,digest,attempts,dispatch,queue,build,push,gate,other,observation,progress,analysis,source,migration,failed_at,api_ready,worker_ready,relay_ready,projection_ready) FROM STDIN CSV;',
      ...rows,
      '\\.',
      '',
    ].join('\n'),
  );
  return verifyReport(traces);
}
async function verifyReport(traces) {
  const observed = traces.filter((t) => t.healthyAt);
  assert.equal(sql('SELECT count(*) FROM cicd_deployment_commits;'), String(observed.length));
  const {
    url,
    tables: [summary, bars, stages, evidence],
  } = await dashboardTables(
    'careflow-trace',
    Math.min(...traces.map((t) => Date.parse(t.selected))) - 1000,
  );
  assert.deepEqual(
    [summary.length, bars.length, stages.length, evidence.length],
    [traces.length, observed.length, traces.length, traces.length],
  );
  for (const t of traces) {
    const row = summary.find((r) => r[0] === t.number);
    assert.deepEqual(row.slice(2, 6), [t.pr, t.trigger, t.id, t.state]);
    assert.equal(row[7], t.lead);
    const totals = stages.find((r) => r[0] === t.number);
    assert.equal(totals[9], t.dispatch + t.queue + t.build + t.push + t.gate + t.other);
    assert.equal(totals[10], t.healthyAt ? t.progress + t.analysis : null);
    assert.equal(evidence.find((r) => r[0] === t.number)[7], t.healthyAt ? 'Synced' : null);
    if (t.healthyAt) {
      const parts = bars.find((r) => r[0] === row[1] + ' #' + t.number);
      assert.equal(
        parts.slice(1).reduce((a, b) => a + b, 0),
        t.lead - t.dispatch,
      );
    }
    console.log(
      [
        t.portal,
        'PR #' + t.pr,
        'pin #' + t.number,
        t.state,
        t.lead === null ? 'unknown' : t.lead + 's from merge',
      ].join(' · '),
    );
  }
  return url;
}

const down = () => compose(['down', '--volumes']);
async function devHistory() {
  const context = await sandboxContext(run, selectedContext());
  const cm = JSON.parse(
    await run('kubectl', [
      '--context',
      context,
      '-n',
      'careflow-dev-release',
      'get',
      'configmap',
      'release-history',
      '-o',
      'json',
    ]),
  );
  const state = JSON.parse(cm.data['history.json']);
  assert.equal(state.version, 1);
  const rows = state.rows.slice(0, 15);
  const inputs = rows.map((t) => ({
    pr: t.pr,
    run: t.id,
    attempt: t.attempt,
    pins: { [t.portal]: t.number },
    observations: { [t.portal]: t.evidence },
  }));
  console.log(
    'Dev snapshot at',
    state.checkedAt,
    '· Pending metadata:',
    state.runs.filter((r) => r.gaps.length).length,
  );
  const result = await collectTraces(inputs);
  for (const [i, t] of result.traces.entries()) {
    const record = { ...rows[i] };
    delete record.evidence;
    if (record.failedAt && result.traces[i].state === 'Rejected')
      assert.equal(record.failedAt, rows[i].evidence.failedAt);
    if (record.failedAt) t.failedAt = record.failedAt;
    assert.deepEqual(t, record, 'Dev record differs from independent Git replay');
  }
  return result;
}
async function persistentTest({ pulls, traces }, up) {
  const input = JSON.parse(readFileSync(root + 'releases.json', 'utf8'));
  const rows = traces.map((t) => {
    const sample = input.find((i) => i.run === t.id).observations?.[t.portal];
    return sample ? { ...t, evidence: { ...sample, portal: t.portal } } : t;
  });
  const password = secret();
  sql(
    [
      "CREATE ROLE careflow_trace LOGIN PASSWORD '" + password + "';",
      'GRANT CONNECT ON DATABASE lake TO careflow_trace;',
      'CREATE ROLE careflow_report;',
      readFileSync(root + 'trace.sql', 'utf8'),
      readFileSync('infra/operations/devlake-grants.sql', 'utf8'),
      'GRANT SELECT ON release_trace,release_monitor,release_recovery TO report;',
    ].join('\n'),
  );
  function exercise(initial) {
    const id = compose(['ps', '-q', 'devlake']);
    assert.match(id, /^[a-f0-9]{64}$/);
    const result = spawnSync(
      'docker',
      [
        'run',
        '--rm',
        '-i',
        '--network',
        'container:' + id,
        '--read-only',
        '-e',
        'TRACE_PASSWORD',
        '-v',
        process.cwd() +
          '/scripts/platform/devlake-sync-lab.mjs:/app/scripts/platform/devlake-sync-lab.mjs:ro',
        'careflow-history:local',
        'node',
        'scripts/platform/devlake-sync-lab.mjs',
      ],
      {
        env: { ...process.env, TRACE_PASSWORD: password },
        input: JSON.stringify({ rows, pulls, initial }),
        encoding: 'utf8',
        timeout: 90000,
      },
    );
    if (result.status !== 0)
      throw Error(
        'Sync exercise failed: ' +
          result.stderr.replaceAll(password, '[redacted]').slice(0, 900),
      );
  }
  exercise(true);
  await verifyReport(traces);
  // Change only disposable fixtures. Keep real failures out of the shared dashboard.
  const [failed, restored] = traces
    .filter((t) => t.portal === 'patient')
    .sort((a, b) => Date.parse(a.selected) - Date.parse(b.selected));
  assert.equal(failed.state, 'Unobserved');
  assert.equal(restored.state, 'Healthy');
  assert.equal(
    sql(`UPDATE lab.phases f SET observation='Rejected',failed_at=t.selected_at+interval '1 second'
   FROM release_trace t WHERE f.pin=t.pin AND t.pin_pr=${failed.number};
   SELECT restored_by,detect_seconds FROM release_recovery;`),
    restored.number + '|1',
  );
  const {
    tables: [heartbeat, counts, weekly, medians, recovery, backend],
  } = await dashboardTables('careflow-engineering', Date.parse(failed.selected) - 86400000);
  assert.equal(heartbeat[0][0], 'Current');
  assert.equal(counts.length, 3);
  assert.ok(counts.every((r) => r[2] === 1 && r[7] === null));
  assert.equal(
    weekly.reduce((a, b) => a + b, 0),
    3,
  );
  assert.equal(medians.length, 3);
  assert.equal(recovery[0][4], restored.number);
  assert.equal(
    recovery[0][5],
    (Date.parse(restored.healthyAt) - Date.parse(failed.selected)) / 1000 - 1,
  );
  assert.equal(backend.length, 0);
  assert.equal(
    sql(`BEGIN;
    UPDATE lab.observer SET api_checked=now()-interval '15 minutes';
    SELECT status FROM release_monitor;
    UPDATE lab.observer SET reported=now()-interval '10 minutes';
    SELECT status FROM release_monitor;
    UPDATE pull_requests SET merged_date=now()-interval '100 days' WHERE pull_request_key=${restored.number};
    UPDATE cicd_deployments SET started_date=now()-interval '100 days' WHERE name='patient';
    SET LOCAL ROLE careflow_trace;
    SELECT lab.prune_history(),lab.prune_history();
    RESET ROLE;
    SELECT count(*) FROM lab.phases;
    SELECT count(*) FROM cicd_deployment_commits;
    SELECT count(*) FROM cicd_deployments;
    SELECT count(*) FROM pull_requests WHERE pull_request_key=${restored.pr};
    ROLLBACK;`),
    'Collector stale\nReporter stale\n1|0\n5\n2\n2\n1',
  );
  sql(
    "UPDATE lab.phases SET observation='Unobserved', failed_at=NULL WHERE observation='Rejected'",
  );
  console.log(
    'Engineering metrics, recovery attribution, stale heartbeat and scoped retention passed.',
  );
  compose([...up, '--force-recreate']);
  exercise(false);
  const url = await verifyReport(traces);
  console.log('Reporter replay and restart passed without duplicate deployments.');
  return url;
}
async function verify() {
  if (github || trace) console.log('Reading GitHub PRs and Actions metadata on the host.');
  const data = trace
    ? target === 'dev'
      ? await devHistory()
      : await collectTraces(JSON.parse(readFileSync(target ?? root + 'releases.json', 'utf8')))
    : github
      ? await collectHistory()
      : null;
  console.log('Starting ' + project + ' and waiting for DevLake migrations.');
  const up = ['up', '-d', '--wait', '--wait-timeout', '390'];
  compose(up);
  if (persistent) return persistentTest(data, up);
  if (trace) return releaseSnapshot(data);
  if (github) return githubSnapshot(data);
  sql(readFileSync(root + 'report.sql', 'utf8'));
  const connections = samples.map(([name]) => {
    const { id } = post('', { name });
    assert.ok(Number.isSafeInteger(id) && id > 0);
    return id;
  });
  assert.equal(new Set(connections).size, samples.length);
  // A rejected candidate must not appear as a fourth successful release.
  deliver(connections[2], ['patient', 'synthetic-rejected', '05:21:00', '05:21:18'], 'FAILURE');
  const peers = samples.slice(0, 2);
  peers.forEach((sample, i) => deliver(connections[i], sample));
  await checkDashboard(peers);
  deliver(connections[2], samples[2]);
  compose(['stop', 'devlake']);
  await checkDashboard();
  console.log(
    'Three portal pins readable with DevLake stopped. Recreating containers and replaying.',
  );
  compose([...up, '--force-recreate']);
  await checkDashboard();
  samples.forEach((sample, i) => deliver(connections[i], sample));
  assert.equal(
    sql(
      'SELECT count(*), count(DISTINCT cicd_scope_id), count(DISTINCT commit_sha), ' +
        "count(*) FILTER (WHERE result = 'FAILURE') FROM cicd_deployment_commits;",
    ),
    '4|3|1|1',
  );
  assert.equal(sql('SELECT count(*) FROM cicd_deployments;'), '4');
  assert.equal(
    sql(
      "SELECT table_name, privilege_type FROM information_schema.role_table_grants WHERE grantee = 'report' AND table_schema = 'public';",
    ),
    'portal_releases|SELECT',
  );
  const url = await checkDashboard();
  console.log(
    'Replay passed. Three releases, one rejected candidate, no duplicates. Grafana readback passed.',
  );
  return url;
}

if (mode === 'down') {
  down();
} else {
  let keep = false;
  try {
    const url = await verify();
    if (mode === 'up' || mode === 'github' || mode === 'trace') {
      keep = true;
      console.log(url);
      console.log('Remove this lab with pnpm lab:devlake down ' + project);
    }
  } finally {
    if (!keep) down();
  }
}
