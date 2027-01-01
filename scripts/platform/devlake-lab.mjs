// Offline release replay. Only the loopback Grafana viewer has a published port.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [mode = 'up', target, ...extra] = process.argv.slice(2);
const secret = () => randomBytes(32).toString('hex');
const root = 'infra/local/devlake/';
const project = mode === 'down' ? target : 'careflow-ef05a-' + secret().slice(0, 12);
if (
  !['up', 'test', 'down'].includes(mode) ||
  !/^careflow-ef05a-[a-f0-9]{12}$/.test(project) ||
  (target && mode !== 'down') ||
  extra.length
) {
  throw Error('Usage: pnpm lab:devlake [up | test | down <lab-project>]');
}

const env = {
  ...process.env,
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
  const repoUrl = 'https://github.com/GeekEast/nestjs-101';
  post('/' + connection + '/deployments', {
    id: ['dev', name, pin].join(':'),
    name,
    result,
    startedDate,
    finishedDate,
    environment: 'DEVELOPMENT',
    deploymentCommits: [{ repoUrl, commitSha: source, result, startedDate, finishedDate }],
  });
}

async function checkDashboard(expected = samples) {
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
  const { dashboard, meta } = await get('/api/dashboards/uid/careflow-devlake');
  const [panel] = dashboard.panels;
  const results = await get('/api/ds/query', {
    queries: [{ ...panel.targets[0], datasource: panel.datasource }],
    from: String(Date.parse(dashboard.time.from)),
    to: String(Date.parse(dashboard.time.to)),
  });
  const values = results.results.A.frames[0].data.values;
  const rows = values[0].map((_, i) => values.map((column) => column[i]));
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
  return url + meta.url;
}

const down = () => compose(['down', '--volumes']);
async function verify() {
  console.log('Starting ' + project + ' and waiting for DevLake migrations.');
  const up = ['up', '-d', '--wait', '--wait-timeout', '390'];
  compose(up);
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
    if (mode === 'up') {
      keep = true;
      console.log(url);
      console.log('Remove this lab with pnpm lab:devlake down ' + project);
    }
  } finally {
    if (!keep) down();
  }
}
