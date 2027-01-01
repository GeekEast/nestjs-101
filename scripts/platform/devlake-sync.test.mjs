import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, parseAllDocuments } from 'yaml';
import { changes, facts, sync } from './devlake-sync.mjs';

const now = (n) => new Date(Date.UTC(2027, 0, 1, 0, 0, n)).toISOString();
const portal = 'patient';
const source = 'a'.repeat(40),
  pin = 'b'.repeat(40),
  digest = 'sha256:' + 'c'.repeat(64);
const observation = {
  pin,
  portal,
  revision: source,
  digest,
  ok: true,
  parity: true,
  sync: 'Synced',
  health: 'Healthy',
  phase: 'Succeeded',
  target: 'ab12',
  active: 'ab12',
  analysis: 'Successful',
  progressingAt: now(35),
  healthyAt: now(55),
};
const row = {
  pin,
  portal,
  source,
  pr: 1,
  number: 2,
  id: 3,
  candidate: 'd'.repeat(40),
  digest,
  attempts: 1,
  trigger: 'Manual',
  selected: now(30),
  dispatch: 5,
  queue: 10,
  build: 2,
  push: 3,
  gate: 4,
  other: 6,
  progress: 5,
  analysis: 20,
  healthyAt: now(55),
  state: 'Healthy',
  lead: 55,
  evidence: observation,
};
const state = { version: 1, rows: [row] };
const prs = [source, pin].map((id, i) => ({
  number: i + 1,
  merge_commit_sha: id,
  head: { sha: id },
  created_at: now(-5),
  merged_at: now(i * 30),
  base: { ref: 'main', repo: { full_name: 'GeekEast/nestjs-101' } },
}));

test('retries can improve an unknown result but cannot erase a confirmed release', () => {
  assert.deepEqual(changes(state, []), [row]);
  assert.deepEqual(changes(state, [{ pin, observation: 'Unobserved' }]), [row]);
  assert.deepEqual(changes(state, [{ pin, observation: 'Healthy' }]), []);
  assert.deepEqual(
    changes({ ...state, rows: [{ ...row, state: 'Rejected' }] }, [
      { pin, observation: 'Healthy' },
    ]),
    [],
  );
  const check = (t) => facts(t, { mergedDate: now(0) }, { mergedDate: now(30) });
  assert.equal(check(row).length, 23);
  for (const change of [
    { lead: 53 },
    { analysis: 21 },
    { queue: -1 },
    { state: 'Unobserved' },
    { evidence: undefined },
    { evidence: { ...observation, active: 'old' } },
  ]) {
    assert.throws(() => check({ ...row, ...change }));
  }
});

test('lost webhook acknowledgement and failed SQL readback are safe to redeliver', async () => {
  const events = [],
    commands = [];
  let failure = 'webhook';
  const post = async (path, data) => {
    if (path === undefined)
      return [
        { name: portal, id: 2 },
        { name: 'github-history', id: 1 },
      ];
    assert.ok(!JSON.stringify(data).includes('private'));
    if (path.endsWith('/deployments')) {
      events.push(data.id);
      if (failure === 'webhook') throw Error('ack lost');
    }
  };
  const db = {
    async query(sql) {
      commands.push(sql.split(' ')[0]);
      if (sql.startsWith('INSERT')) return { rowCount: 1 };
      if (sql.includes('public.release_trace'))
        return { rows: failure === 'view' ? [] : [{ observation: 'Healthy', lead: 55 }] };
      return { rows: [] };
    },
  };
  const run = () =>
    sync(db, state, { api: async () => prs.map((p) => ({ ...p, title: 'private' })) }, post);
  assert.equal((await run()).failed, 1);
  assert.ok(!commands.includes('INSERT'));
  failure = 'view';
  assert.equal((await run()).failed, 1);
  assert.equal(commands.at(-1), 'ROLLBACK');
  failure = null;
  assert.equal((await run()).stored, 1);
  assert.equal(commands.at(-1), 'COMMIT');
  assert.equal(new Set(events).size, 1);
  assert.equal(events.length, 3);
});

test('only the reporter reads the fixed history object and only the database view feeds Grafana', () => {
  const read = (p) => readFileSync(p, 'utf8');
  const docs = parseAllDocuments(read('infra/operations/devlake-access.yaml')).map((d) =>
    d.toJS(),
  );
  assert.deepEqual(
    docs.map((d) => d.kind),
    ['ServiceAccount', 'NetworkPolicy', 'Role', 'RoleBinding'],
  );
  assert.equal(docs[0].automountServiceAccountToken, false);
  assert.deepEqual(docs[1].spec.ingress, []);
  assert.deepEqual(docs[2].rules, [
    {
      apiGroups: [''],
      resources: ['configmaps'],
      resourceNames: ['release-history'],
      verbs: ['get'],
    },
  ]);
  assert.deepEqual(docs[3].subjects, [
    { kind: 'ServiceAccount', name: 'careflow-trace', namespace: 'careflow' },
  ]);
  const [ds] = parse(read('infra/observe/trace-source.yaml')).datasources;
  assert.equal(ds.user, 'careflow_report');
  assert.equal(ds.jsonData.sslmode, 'verify-full');
  assert.ok(ds.jsonData.maxOpenConns <= 2);
  assert.ok(!ds.editable);
  const dashboard = JSON.parse(read('infra/observe/trace.json'));
  assert.ok(
    dashboard.panels.every(
      (p) =>
        p.datasource.uid === ds.uid &&
        p.targets.every((t) => t.rawSql.includes('FROM release_trace')),
    ),
  );
  const chart = read('infra/observe/templates/devlake.yaml');
  assert.ok(
    chart.includes(parse(read('infra/local/devlake/compose.yaml')).services.devlake.image),
  );
  assert.doesNotMatch(chart, /kind: (Service|Ingress|Secret)\b/);
});
