import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';

export async function until(label, check, seconds = 150) {
  for (let i = 0; i < seconds; i += 2) {
    if (await check()) {
      console.log(label);
      return;
    }
    await sleep(2000);
  }
  throw new Error('Timed out: ' + label);
}

export async function proxy({ kube }) {
  kube(
    ['apply', '-f', '-'],
    `apiVersion: v1
kind: Service
metadata: {name: db-proxy}
spec:
  selector: {app: proxy}
  ports:
    - {name: postgres, port: 5432}
    - {name: control, port: 8474}
---
apiVersion: v1
kind: Pod
metadata:
  name: proxy
  labels: {app: proxy}
spec:
  automountServiceAccountToken: false
  containers:
    - name: proxy
      image: ghcr.io/shopify/toxiproxy:2.13.0@sha256:5d3dae09bc185dcc5ff6cf43abf6062a4a720aff0c4306a471e773acdcd107aa
      args: ['-host','0.0.0.0']
      readinessProbe:
        httpGet: {path: /version, port: 8474}
        periodSeconds: 2`,
  );
  kube(['wait', '--for=condition=Ready', 'pod/proxy', '--timeout=150s']);
  kube([
    'exec',
    'sqs',
    '--',
    'curl',
    '-fsS',
    '--retry',
    '5',
    '--retry-connrefused',
    '-H',
    'Content-Type: application/json',
    '-d',
    JSON.stringify({ name: 'pg', listen: '0.0.0.0:5432', upstream: 'db:5432' }),
    'http://db-proxy:8474/proxies',
  ]);
}

export async function exercise({ kube, probe, get }) {
  const sql = (statement, db = 'postgres') =>
    get(
      'exec',
      'db',
      '--',
      'psql',
      '-U',
      'postgres',
      '-d',
      db,
      '-v',
      'ON_ERROR_STOP=1',
      '-Atc',
      statement,
    );
  const drain = () =>
    until(
      'Inbox caught up with every fact',
      () =>
        sql(
          'SELECT count(*) FROM facts f LEFT JOIN activity_inbox i ON f.id=i.event_id WHERE i.event_id IS NULL',
        ) === '0',
    );
  const rollout = (role) =>
    kube(['rollout', 'status', 'deployment/careflow-' + role, '--timeout=120s']);
  const setAutoSync = (enabled) =>
    kube([
      '-n',
      'argocd',
      'patch',
      'application',
      'careflow',
      '--type=merge',
      '-p',
      JSON.stringify({ spec: { syncPolicy: { automated: { enabled } } } }),
    ]);
  setAutoSync(false);
  const pod = () =>
    get('get', 'pods', '-l', 'app=careflow-api', '-o', 'jsonpath={.items[0].metadata.name}');
  kube(['delete', 'pod', pod(), '--wait=false']);
  rollout('api');
  probe();
  const scale = (r, n) => kube(['scale', 'deploy/careflow-' + r, '--replicas=' + n]);
  scale('worker', 0);
  kube(['wait', '--for=delete', 'pod', '-l', 'app=careflow-worker', '--timeout=90s']);
  probe('pending');
  assert.ok(
    +sql('SELECT count(*) FROM facts WHERE id NOT IN (SELECT event_id FROM activity_inbox)') >
      0,
  );
  scale('worker', 2);
  rollout('worker');
  await drain();
  const queue = (app) =>
    kube([
      'patch',
      'service/sqs',
      '--type=merge',
      '-p',
      JSON.stringify({ spec: { selector: { app } } }),
    ]);
  queue('unavailable');
  kube(['rollout', 'restart', 'deploy/careflow-relay']);
  rollout('relay');
  probe('pending');
  await until(
    'Queue outage retained leased intent',
    () => +sql('SELECT count(*) FROM outbox WHERE sent_at IS NULL AND lease IS NOT NULL') > 0,
    40,
  );
  queue('sqs');
  await drain();

  const proxy = (path, data) =>
    kube([
      'exec',
      'sqs',
      '--',
      'curl',
      '-fsS',
      '-o',
      '/dev/null',
      '-H',
      'Content-Type: application/json',
      ...(data ? ['-d', JSON.stringify(data)] : ['-X', 'DELETE']),
      'http://db-proxy:8474/proxies/pg' + path,
    ]);
  const health = () =>
    get(
      'exec',
      pod(),
      '--',
      'node',
      '-e',
      'Promise.all(["live","ready"].map(async p=>(await fetch("http://localhost:3100/health/"+p,{signal: AbortSignal.timeout(10000)})).status)).then(r=>console.log(r.join(",")))',
    );
  proxy('', { enabled: false });
  await until(
    'Liveness survived SQL outage and readiness failed',
    () => health() === '200,503',
    35,
  );
  proxy('', { enabled: true });
  await until('Readiness recovered', () => health() === '200,200', 60);
  // Force more concurrent queries than the five available pool slots.
  proxy('/toxics', {
    name: 'slow',
    type: 'latency',
    stream: 'downstream',
    attributes: { latency: 1200 },
  });
  try {
    kube(['exec', pod(), '--', 'node', '-e', readinessBurst]);
  } finally {
    proxy('/toxics/slow');
  }
  probe();
  await drain();
  // Dump only this disposable database. Never write the backup to the host.
  kube([
    'exec',
    'db',
    '--',
    'sh',
    '-ec',
    'createdb -U postgres restored && pg_dump -U postgres -Fc postgres -f /tmp/lab.dump && pg_restore --exit-on-error -U postgres -d restored /tmp/lab.dump && rm /tmp/lab.dump',
  ]);
  for (const table of ['appointments', 'facts', 'activity_inbox', 'outbox', 'audit']) {
    const query =
      'SELECT md5(string_agg(row_to_json(t)::text, chr(10) ORDER BY row_to_json(t)::text)) FROM ' +
      table +
      ' t';
    const snapshot = sql(query);
    assert.match(snapshot, /^[a-f0-9]{32}$/);
    assert.equal(sql(query, 'restored'), snapshot, table);
  }
  console.log('Restored appointments, events, receipts, outbox and audit match');
  setAutoSync(true);
}

const readinessBurst = [
  'const start=Date.now()',
  'Promise.all(Array.from({length:30},async()=>{const r=await fetch("http://localhost:3100/health/ready",{signal:AbortSignal.timeout(15000)});return r.status})).then(statuses=>{',
  'const rejected=statuses.filter(s=>s===503).length',
  'console.log(JSON.stringify({rejected,durationMs:Date.now()-start}))',
  'if(!rejected || statuses.some(s=>![200,503].includes(s)))process.exitCode=1',
  '})',
].join(';');
