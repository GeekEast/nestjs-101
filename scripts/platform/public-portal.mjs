// Exercise the rendered portal proxy with synthetic backends, without AWS access.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseAllDocuments } from 'yaml';

const host = 'dev.example.test';
const id = '00000000-0000-4000-8000-000000000001';
const arn =
  'arn:aws:elasticloadbalancing:ap-southeast-2:123456789012:targetgroup/careflow-dev-portal/0123456789abcdef';
const run = (cmd, ...args) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: 'pipe' }).trim();
const render = (hostname, group, dns = '172.20.0.10') =>
  run(
    'helm',
    'template',
    'portal',
    'infra/public-dev/gateway',
    '--set-string',
    'hostname=' + hostname + ',targetGroupArn=' + group + ',clusterDns=' + dns,
  );
assert.throws(() => render('preview.example.test', arn));
assert.throws(() => render(host, arn, '203.0.113.10'));
assert.throws(() => render(host, arn.replace('dev-portal', 'admin')));
const objects = parseAllDocuments(render(host, arn)).map((doc) => doc.toJS());
const get = (kind) => objects.find((o) => o.kind === kind);
const pod = get('Deployment').spec.template.spec;
const policy = get('NetworkPolicy').spec;
assert.deepEqual(policy.podSelector.matchLabels, get('Service').spec.selector);
assert.deepEqual(policy.egress[2].to, [{ ipBlock: { cidr: '172.20.0.10/32' } }]);
assert.deepEqual(policy.ingress[0].from, [{ ipBlock: { cidr: '10.47.0.0/23' } }]);
assert.deepEqual(
  policy.egress.flatMap((rule) => rule.ports.map((p) => p.port)),
  [3100, 8080, 53, 53],
);
assert.equal(pod.automountServiceAccountToken, false);
assert.equal(get('Service').spec.type, 'ClusterIP');
assert.deepEqual(get('TargetGroupBinding').spec, {
  targetGroupARN: arn,
  targetType: 'ip',
  serviceRef: { name: 'public-portal', port: 8181 },
});
const config = get('ConfigMap')
  .data['nginx.conf'].replace('careflow-api:3100', '127.0.0.1:3100')
  .replace('careflow-web:8080', '127.0.0.1:8080')
  .replace(
    'http {',
    `http {
server {
  listen 8080;
  add_header Set-Cookie "web=blocked";
  return 200 "web:$uri:$http_cookie";
}
server {
  listen 3100;
  add_header Set-Cookie "sid=${id}; Domain=example.test; Path=/bad" always;
  if ($request_method = POST) { return 201 "$uri:$http_x_careflow_portal"; }
  if ($request_method = DELETE) { return 204; }
  return 200 "$request_uri:$http_x_clinic:$http_x_careflow_portal:$http_authorization:$http_cookie";
}`,
  );
const dir = mkdtempSync(join(tmpdir(), 'portal-'));
let container;
try {
  writeFileSync(join(dir, 'nginx.conf'), config);
  container = run(
    'docker',
    'run',
    '--rm',
    '-d',
    '--user',
    '101:101',
    '--read-only',
    '--tmpfs',
    '/tmp',
    '-v',
    // Linux mkdtemp directories are 0700. Bind only the synthetic file for UID 101.
    join(dir, 'nginx.conf') + ':/config/nginx.conf:ro',
    '-p',
    '127.0.0.1::8181',
    pod.containers[0].image,
    'nginx',
    '-c',
    '/config/nginx.conf',
    '-g',
    'daemon off;',
  );
  const port = Number(run('docker', 'port', container, '8181/tcp').split(':').at(-1));
  function send(path, method = 'GET', headers = {}) {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port,
          agent: false,
          method,
          path,
          headers: { host, ...headers },
        },
        (res) => {
          let body = '';
          res.on('data', (data) => {
            body += data;
          });
          res.on('end', () =>
            resolve([
              res.statusCode,
              res.headers.location ?? body,
              res.headers['set-cookie'] ?? [],
            ]),
          );
        },
      );
      req.setTimeout(5000, () => req.destroy(new Error('Portal timeout')));
      req.on('error', reject);
      req.end();
    });
  }
  for (let i = 0; ; i++) {
    try {
      await send('/');
      break;
    } catch (e) {
      if (i >= 20) throw e;
      await delay(200);
    }
  }
  const name = '__Host-careflow-dev';
  const cookie = 'sid=ignore; ' + name + '=' + id + '; unrelated=blocked';
  const origin = 'https://' + host;
  const session = '/api/auth/session';
  assert.deepEqual(await send('/?clinic=south'), [302, '/patient?clinic=south', []]);
  assert.equal((await send('/readyz', 'GET', { host: '10.47.16.5:8181' }))[0], 200);
  assert.equal((await send('/patient', 'GET', { host: 'other.example.test' }))[0], 404);
  for (const path of [
    '/patient',
    '/clinician/',
    '/app/clinician',
    '/app/patient',
    '/assets/index-abcdefgh.js',
    '/assets/index-12345678.css',
    '/portraits/practitioners.webp',
  ]) {
    assert.deepEqual(await send(path, 'GET', { cookie }), [200, 'web:' + path + ':', []]);
  }
  for (const path of [
    '/readyz',
    '/index.html',
    '/docs',
    '/docs-json',
    '/api/docs-json',
    '/metrics',
    '/api/metrics',
    '/api/health/ready',
    '/api/audit',
    '/api/patients',
    '/api/invoices',
    '/api/appointments/' + id + '/chart',
    '/clinician/availability',
    '/api/../docs',
    '/api/%73lots',
    '/api/../api/slots',
    '/api//slots',
    '/assets/missing.map',
  ]) {
    assert.equal((await send(path))[0], 404, path);
  }
  for (const path of [
    '/api/practitioners',
    '/api/auth/token',
    '/api/appointments/' + id + '/complete',
    '/api/slots',
  ]) {
    assert.equal((await send(path, 'POST'))[0], 404, path);
  }
  assert.equal((await send(session, 'POST', { origin: 'https://other.example.test' }))[0], 403);
  assert.equal((await send(session, 'GET', { 'sec-fetch-site': 'same-site' }))[0], 403);
  assert.deepEqual(await send(session, 'POST', { origin, 'x-careflow-portal': 'internal' }), [
    201,
    '/auth/session:public',
    [name + '=' + id + '; Path=/; Max-Age=900; Secure; HttpOnly; SameSite=Strict'],
  ]);
  for (const path of [
    session,
    '/api/practitioners',
    '/api/slots?offset=10',
    '/api/appointments',
    '/api/clinician/availability?from=2028-01-03',
  ]) {
    assert.deepEqual(
      await send(path, 'GET', { cookie, authorization: 'Bearer ignore', 'x-clinic': 'south' }),
      [200, path.slice(4) + ':south:public::sid=' + id, []],
    );
  }
  for (const path of [
    '/api/patients',
    '/api/appointments',
    '/api/appointments/' + id + '/cancel',
    '/api/clinician/availability',
  ]) {
    assert.deepEqual(await send(path, 'POST', { origin }), [
      201,
      path.slice(4) + ':public',
      [],
    ]);
  }
  assert.deepEqual(await send('/api/clinician/availability/' + id, 'DELETE', { origin }), [
    204,
    '',
    [],
  ]);
  assert.deepEqual(await send(session, 'DELETE', { origin }), [
    204,
    '',
    [name + '=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict'],
  ]);
  assert.equal(
    (await send('/api/slots', 'GET', { cookie: 'sid=' + id }))[1],
    '/slots::public::',
  );
  let throttled = false;
  for (let i = 0; i < 12; i++) {
    if (
      (await send(session, 'POST', { origin, 'x-forwarded-for': '192.0.2.' + i }))[0] === 429
    ) {
      throttled = true;
      break;
    }
  }
  assert.ok(throttled);
  assert.equal((await send(session, 'DELETE', { origin }))[0], 204);
  console.log('Public portal host, routes, origin, cookies, headers and limits passed.');
} finally {
  if (container) run('docker', 'rm', '-f', container);
  rmSync(dir, { recursive: true, force: true });
}
