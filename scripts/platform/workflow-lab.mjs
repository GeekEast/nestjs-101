import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import { parse, parseAllDocuments } from 'yaml';
import { setTimeout as wait } from 'node:timers/promises';

const dir = mkdtempSync(join(tmpdir(), 'cf-workflow-'));
const name = 'wf-' + randomUUID().slice(0, 10);
const env = { ...process.env, KUBECONFIG: join(dir, 'config') };
const context = 'kind-' + name;
const run = (cmd, args, input) =>
  execFileSync(cmd, args, {
    input,
    env,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 4 * 1024 * 1024,
    timeout: 240000,
  });
const kube = (args, input) => run('kubectl', ['--context', context, ...args], input);
const apply = (resource) => kube(['apply', '-f', '-'], JSON.stringify(resource));
const read = (file) => readFileSync(join(dir, file), 'utf8');
const ssl = (...args) =>
  execFileSync(
    process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl',
    args,
    { cwd: dir, stdio: 'pipe' },
  );
function certificate(host, usage, prefix) {
  const key = prefix + '.key',
    crt = prefix + '.crt';
  ssl(
    'req',
    '-new',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-subj',
    '/CN=' + host,
    '-keyout',
    key,
    '-out',
    prefix + '.csr',
  );
  writeFileSync(
    join(dir, 'ext'),
    'subjectAltName=DNS:' + host + '\nextendedKeyUsage=' + usage + '\n',
  );
  ssl(
    'x509',
    '-req',
    '-in',
    prefix + '.csr',
    '-CA',
    'ca.crt',
    '-CAkey',
    'ca.key',
    '-CAcreateserial',
    '-days',
    '1',
    '-extfile',
    'ext',
    '-out',
    crt,
  );
  return { 'tls.crt': read(crt), 'tls.key': read(key), 'ca.crt': read('ca.crt') };
}
const secret = (name, stringData) =>
  apply({ apiVersion: 'v1', kind: 'Secret', metadata: { name }, stringData });
function database(external) {
  writeFileSync(join(dir, 'lab-pass'), randomUUID(), { mode: 0o600 });
  ssl(
    'req',
    '-new',
    '-x509',
    '-days',
    '1',
    '-nodes',
    '-newkey',
    'rsa:2048',
    '-subj',
    '/CN=isolated',
    '-keyout',
    'ca.key',
    '-out',
    'ca.crt',
  );
  secret('postgres-tls', certificate('db', 'serverAuth', 'db'));
  secret('careflow-temporal-server', certificate('careflow-temporal', 'serverAuth', 'gateway'));
  certificate('careflow-api', 'clientAuth', 'tls');
  // Render the ExternalSecret's Go template with Helm and disposable values on stdin.
  const target = external.spec.target;
  const sql = { SQL_HOST: 'db', SQL_PASSWORD: randomBytes(24).toString('hex') };
  const chart = join(dir, 'lab');
  mkdirSync(join(chart, 'templates'), { recursive: true });
  writeFileSync(join(chart, 'Chart.yaml'), 'apiVersion: v2\nname: lab\nversion: 0.1.0\n');
  writeFileSync(
    join(chart, 'templates', 'server.yaml'),
    '{{ with .Values }}\n' + target.template.data['development.yaml'] + '\n{{ end }}',
  );
  const server = run('helm', ['template', 'lab', chart, '-f', '-'], JSON.stringify(sql));
  secret(target.name, { ...sql, 'development.yaml': server });
  apply({
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: 'careflow-rds-ca' },
    data: {
      'global-bundle.pem': read('ca.crt'),
      'init.sql': readFileSync('infra/workflows/bootstrap.sql', 'utf8'),
    },
  });
  apply({
    apiVersion: 'v1',
    kind: 'Service',
    metadata: { name: 'db' },
    spec: { selector: { app: 'lab-db' }, ports: [{ port: 5432 }] },
  });
  apply({
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: { name: 'postgres', labels: { app: 'lab-db' } },
    spec: {
      automountServiceAccountToken: false,
      securityContext: { fsGroup: 70, runAsUser: 70, runAsGroup: 70 },
      volumes: [
        { name: 'tls', secret: { secretName: 'postgres-tls', defaultMode: 0o440 } },
        { name: 'init', configMap: { name: 'careflow-rds-ca' } },
        { name: 'pg', emptyDir: {} },
      ],
      containers: [
        {
          name: 'pg',
          image: parse(readFileSync('compose.yaml', 'utf8')).services.postgres.image,
          args: [
            'postgres',
            '-c',
            'ssl=on',
            '-c',
            'ssl_cert_file=/tls/tls.crt',
            '-c',
            'ssl_key_file=/tls/tls.key',
          ],
          env: [
            {
              name: 'SQL_PASSWORD',
              valueFrom: { secretKeyRef: { name: target.name, key: 'SQL_PASSWORD' } },
            },
            { name: 'POSTGRES_PASSWORD', value: read('lab-pass') },
            { name: 'PGDATA', value: '/var/lib/postgresql/data/data' },
          ],
          volumeMounts: [
            { name: 'tls', mountPath: '/tls', readOnly: true },
            {
              name: 'init',
              mountPath: '/docker-entrypoint-initdb.d/init.sql',
              subPath: 'init.sql',
              readOnly: true,
            },
            { name: 'pg', mountPath: '/var/lib/postgresql/data' },
          ],
          readinessProbe: {
            exec: { command: ['pg_isready', '-h', '127.0.0.1', '-U', 'postgres'] },
            periodSeconds: 3,
          },
        },
      ],
    },
  });
}
function platform(docs) {
  for (const d of docs)
    if (['ConfigMap', 'Service', 'Deployment', 'NetworkPolicy'].includes(d?.kind)) apply(d);
}
async function check(phase) {
  const children = [
    ['deploy/careflow-temporal', ':7443', ':8443', ':8080', ':8081'],
    ['pod/postgres', ':5432'],
  ].map((target) =>
    spawn(
      'kubectl',
      ['--context', context, 'port-forward', '--address', '127.0.0.1', ...target],
      { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    ),
  );
  try {
    let output = '';
    for (const child of children)
      child.stdout.on('data', (chunk) => {
        output += chunk;
      });
    for (let n = 0; n < 120 && output.split('Forwarding from').length < 6; n++) await wait(200);
    const ports = [7443, 8443, 8080, 8081, 5432].map((target) => {
      const match = output.match(new RegExp('127[.]0[.]0[.]1:([0-9]+) -> ' + target));
      if (!match) throw Error('Local forward unavailable');
      return match[1];
    });
    const report = run(process.execPath, [
      'apps/api/dist/test/workflows.smoke.js',
      dir,
      ...ports,
      phase,
    ]);
    const id = report.match(/Workflow run ([a-f0-9-]{36})/);
    if (!id) throw Error('No workflow evidence');
    return id[1];
  } finally {
    for (const child of children) child.kill();
  }
}
function ready() {
  kube(['rollout', 'status', 'deployment/careflow-temporal', '--timeout=210s']);
}
try {
  run('kind', [
    'create',
    'cluster',
    '--name',
    name,
    '--kubeconfig',
    env.KUBECONFIG,
    '--image',
    'kindest/node:v1.36.4@sha256:099e049362a1526b2db71494e1947aae99bd16290d7c895f2b7ea312e3cbfaed',
    '--wait',
    '120s',
  ]);
  const docs = parseAllDocuments(run('helm', ['template', 'lab', 'infra/workflows'])).map((d) =>
    d.toJS(),
  );
  database(docs.find((d) => d.kind === 'ExternalSecret'));
  kube(['wait', '--for=condition=Ready', 'pod/postgres', '--timeout=120s']);
  platform(docs);
  ready();
  const id = await check('before');
  console.log('Verified mTLS, capture, read-only mail access and singleton scheduling.');
  kube(['rollout', 'restart', 'deployment/careflow-temporal']);
  ready();
  if ((await check('after')) !== id) throw Error('Lost workflow run');
  console.log(
    'Original history resumed after replacement. The pending invoice settled once after a synthetic timeout.',
  );
} catch (e) {
  console.error('Workflow rehearsal failed:', e.status ?? e.name);
  if (e.stderr)
    console.error(
      String(e.stderr)
        .split('\n')
        .filter((l) => l.startsWith('Isolated transport check failed'))
        .at(-1) ?? 'Check kind, Kubernetes readiness and certificates.',
    );
  process.exitCode = 1;
} finally {
  try {
    run('kind', ['delete', 'cluster', '--name', name, '--kubeconfig', env.KUBECONFIG]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
