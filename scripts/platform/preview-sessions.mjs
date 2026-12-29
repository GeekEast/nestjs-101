// Exercise the chart's TLS listener against disposable, deliberately noisy upstreams.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseAllDocuments } from 'yaml';

const host = 'pr-43.preview.example.test';
const id = '00000000-0000-4000-8000-000000000001';
const name = '__Host-careflow-patient';
const staff = '__Host-careflow-clinician';
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
// Only a trusted preview API may receive the optional doctor credential.
for (const local of [true, false]) {
  const manifests = run(
    'helm',
    'template',
    'review',
    'infra/preview',
    '--set-string',
    'number=43,revision=' +
      'a'.repeat(40) +
      ',repository=123456789012.dkr.ecr.ap-southeast-2.amazonaws.com/careflow-sandbox',
    '--set',
    'local=' + local,
  );
  const pod = parseAllDocuments(manifests)
    .find((doc) => doc.get('kind') === 'Deployment')
    .toJS().spec.template.spec;
  const refs = [...pod.initContainers, ...pod.containers].flatMap((c) => {
    assert.equal(c.envFrom, undefined);
    return (c.env ?? [])
      .filter((e) => e.valueFrom?.secretKeyRef)
      .map((e) => [c.name, e.name, e.valueFrom.secretKeyRef]);
  });
  for (const name of ['temporal', 'mailpit']) {
    const c = pod.initContainers.find((item) => item.name === name);
    assert.equal(c.restartPolicy, 'Always');
    assert.match(c.image, /@sha256:[0-9a-f]{64}$/);
    assert.deepEqual(c.volumeMounts, [{ name: 'tmp-' + name, mountPath: '/tmp' }]);
    assert.equal(c.ports, undefined);
    assert(c.startupProbe.exec);
    if (name === 'temporal') {
      assert.equal(c.args[c.args.indexOf('--ip') + 1], '127.0.0.1');
      assert(c.args.includes('--headless'));
      assert.deepEqual(c.env, [{ name: 'TEMPORAL_ADDRESS', value: '127.0.0.1:7233' }]);
    } else {
      const env = Object.fromEntries(c.env.map((e) => [e.name, e.value]));
      assert.equal(env.MP_UI_BIND_ADDR, '127.0.0.1:8025');
      assert.equal(env.MP_SMTP_BIND_ADDR, '127.0.0.1:1025');
      assert(!Object.keys(env).some((key) => /RELAY|FORWARD/.test(key)));
    }
  }
  const media = pod.initContainers.find((c) => c.name === 'livekit');
  assert.equal(!!media, !local);
  if (media) {
    assert.equal(media.restartPolicy, 'Always');
    assert.equal(media.volumeMounts.length, 1);
    assert.equal(media.volumeMounts[0].subPath, 'livekit.yaml');
    assert.match(media.image, /@sha256:[0-9a-f]{64}$/);
    assert(!pod.hostNetwork);
  }
  assert.deepEqual(
    refs,
    local
      ? []
      : [
          [
            'api',
            'PREVIEW_DOCTOR_PASSWORD',
            { name: 'careflow-preview-doctor', key: 'DOCTOR_PASSWORD', optional: true },
          ],
        ],
  );
}
const split = process.argv.includes('--portals');
if (split) {
  const repository = '123456789012.dkr.ecr.ap-southeast-2.amazonaws.com/careflow-sandbox';
  for (const [i, portal] of ['patient', 'clinician', 'support'].entries()) {
    const digest = 'sha256:' + String(i + 1).repeat(64);
    for (const preview of [false, true]) {
      const values = {
        portal,
        preview,
        local: false,
        repository,
        number: '43',
        revision: 'a'.repeat(40),
        ...(preview
          ? { record: { number: '43', digest } }
          : { image: repository + '@' + digest }),
      };
      const manifests = execFileSync('helm', ['template', portal, 'infra/web', '-f', '-'], {
        input: JSON.stringify(values),
        encoding: 'utf8',
      });
      const objects = parseAllDocuments(manifests).map((doc) => doc.toJS());
      const name = (preview ? 'careflow-pr-43-' : 'careflow-') + portal;
      assert.ok(objects.every((obj) => obj.metadata.name === name));
      const service = objects.find((obj) => obj.kind === 'Service').spec;
      const deployment = objects.find((obj) => obj.kind === 'Deployment').spec.template;
      assert.equal(service.type, 'ClusterIP');
      assert.equal(service.selector.app, name);
      assert.equal(deployment.metadata.labels.app, name);
      assert.equal(deployment.spec.containers[0].image, repository + '@' + digest);
      if (preview)
        assert.deepEqual(objects.find((o) => o.kind === 'NetworkPolicy').spec.egress, []);
    }
  }
}
const objects = parseAllDocuments(
  run(
    'helm',
    'template',
    'preview-edge',
    'infra/preview-edge',
    '--set-string',
    'domain=preview.example.test,zoneId=ZTEST',
    '--set',
    'splitPortals=' + split,
  ),
).map((doc) => doc.toJS());
const image = objects.find((o) => o.kind === 'Deployment').spec.template.spec.containers[0]
  .image;
const config = objects
  .find((o) => o.kind === 'ConfigMap')
  .data['nginx.conf'].replaceAll('RESOLVER', '127.0.0.1')
  .replace(
    'careflow-pr-$number.careflow-previews.svc.cluster.local:5349',
    '127.0.0.1:31$number',
  )
  .replace('$service.careflow-previews.svc.cluster.local:7880', '127.0.0.1:3100')
  .replaceAll('$service.careflow-previews.svc.cluster.local:3100', '127.0.0.1:3100')
  .replaceAll('$service-patient.careflow-previews.svc.cluster.local:8080', '127.0.0.1:8080')
  .replaceAll('$service-clinician.careflow-previews.svc.cluster.local:8080', '127.0.0.1:8081')
  .replaceAll('$service-support.careflow-previews.svc.cluster.local:8080', '127.0.0.1:8082')
  .replace('$service-web.careflow-previews.svc.cluster.local:8080', '127.0.0.1:8080')
  .replace(
    'http {',
    `http {
    server {
      listen 3143;
      return 200 "turn-43";
    }
    server {
      listen 3144;
      return 200 "turn-44";
    }
    server {
      listen 8080;
      absolute_redirect off;
      if ($uri = /app/clinician) { return 308 /clinician$is_args$args; }
      add_header Set-Cookie "tracking=web";
      return 200 "web:$http_cookie";
    }
    server { listen 8081; return 200 "clinician:$http_cookie"; }
    server { listen 8082; return 200 "support:$http_cookie"; }
    server {
      listen 3100;
      set $value "${id}";
      if ($http_x_bad) { set $value "invalid"; }
      set $role $http_x_careflow_portal;
      if ($http_x_wrong) { set $role clinician; }
      add_header Set-Cookie "__Host-careflow-$role=$value; Domain=example.test; Path=/other" always;
      add_header Set-Cookie "tracking=api" always;
      if ($request_method = DELETE) { return 204; }
      if ($http_x_denied) { return 401 'denied'; }
      if ($http_x_pending) { return 202; }
      if ($uri = /auth/workspace) { return 204; }
      if ($uri = /auth/register) { return 204; }
      if ($request_method = POST) { return 201 "$uri"; }
      return 200 "api:$http_cookie";
    }`,
  );

const directory = mkdtempSync(join(tmpdir(), 'preview-edge-'));
let container;
try {
  const openssl =
    process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl';
  run(
    openssl,
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-keyout',
    join(directory, 'tls.key'),
    '-out',
    join(directory, 'tls.crt'),
    '-subj',
    '/CN=' + host,
    '-addext',
    'subjectAltName=DNS:*.preview.example.test',
  );
  writeFileSync(join(directory, 'nginx.conf'), config);
  const ca = readFileSync(join(directory, 'tls.crt'));
  container = run(
    'docker',
    'run',
    '--rm',
    '-d',
    // On Linux, the temporary directory and key are private to the runner UID.
    '--user',
    process.platform === 'linux' ? process.getuid() + ':' + process.getgid() : '101:101',
    '-v',
    directory + ':/tls:ro',
    '-p',
    '127.0.0.1::8443',
    image,
    'nginx',
    '-c',
    '/tls/nginx.conf',
    '-g',
    'daemon off;',
  );
  const port = Number(run('docker', 'port', container, '8443/tcp').split(':').at(-1));
  function send(path, method = 'GET', headers = {}, servername = host) {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port,
          servername,
          ca,
          agent: false,
          path,
          method,
          headers: { host, 'x-careflow-portal': 'patient', ...headers },
        },
        (res) => {
          let body = '';
          res.on('data', (part) => {
            body += part;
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
      req.setTimeout(5000, () => req.destroy(new Error('Gateway timeout')));
      req.on('error', reject);
      req.end();
    });
  }
  for (let attempt = 0; ; attempt++) {
    try {
      await send('/');
      break;
    } catch (error) {
      if (attempt >= 20) throw error;
      await delay(250);
    }
  }
  const session = '/api/auth/session';
  for (const n of [43, 44]) {
    const turn = 'turn-pr-' + n + '.preview.example.test';
    assert.deepEqual(await send('/', 'GET', {}, turn), [200, 'turn-' + n, []]);
  }
  assert.deepEqual(await send('/rtc/validate', 'GET', { cookie: 'sid=private' }), [
    200,
    'api:',
    [],
  ]);
  assert.equal(
    (await send('/rtc', 'GET', { origin: 'https://pr-44.preview.example.test' }))[0],
    403,
  );
  assert.equal((await send('/twirp/livekit.RoomService/CreateRoom', 'POST'))[0], 404);
  const attrs = '; Secure; HttpOnly; SameSite=Strict';
  const cookie = 'sid=' + id + '; other=ignore; ' + name + '=' + id + '; tracking=test';
  assert.deepEqual(await send(session, 'POST', { origin: 'https://' + host }), [
    201,
    '/auth/session',
    [name + '=' + id + '; Path=/; Max-Age=900' + attrs],
  ]);
  assert.deepEqual(await send(session, 'GET', { cookie, 'sec-fetch-site': 'same-origin' }), [
    200,
    'api:' + name + '=' + id,
    [],
  ]);
  assert.deepEqual(await send(session, 'DELETE', { cookie }), [
    204,
    '',
    [name + '=; Path=/; Max-Age=0' + attrs],
  ]);
  const both = cookie + '; ' + staff + '=' + id;
  const doctor = { 'x-careflow-portal': 'clinician', cookie: both };
  assert.deepEqual(await send(session, 'GET', { cookie: both }), [
    200,
    'api:' + name + '=' + id,
    [],
  ]);
  assert.deepEqual(await send(session, 'GET', doctor), [200, 'api:' + staff + '=' + id, []]);
  assert.deepEqual(await send(session, 'POST', doctor), [
    201,
    '/auth/session',
    [staff + '=' + id + '; Path=/; Max-Age=900' + attrs],
  ]);
  assert.deepEqual(await send(session, 'DELETE', doctor), [
    204,
    '',
    [staff + '=; Path=/; Max-Age=0' + attrs],
  ]);
  assert.deepEqual(await send(session, 'POST', { 'x-wrong': 'yes' }), [
    201,
    '/auth/session',
    [],
  ]);
  const ops = '__Host-careflow-support';
  const opsCookie = ops + '=' + id;
  const all = both + '; ' + opsCookie;
  const support = { 'x-careflow-portal': 'support', cookie: all };
  const issued = (key) => [key + '=' + id + '; Path=/; Max-Age=900' + attrs];
  assert.deepEqual((await send(session, 'POST', { 'x-pending': '1' }))[2], issued(name));
  assert.deepEqual((await send(session, 'POST', { ...doctor, 'x-pending': '1' }))[2], []);
  for (const [headers, key] of [
    [{ cookie: all }, name],
    [doctor, staff],
    [support, ops],
  ]) {
    const swap = '/api/auth/workspace';
    assert.deepEqual(
      (await send('/api/auth/register', 'POST', headers))[2],
      key === name ? issued(name) : [],
    );
    assert.deepEqual((await send(swap, 'POST', headers))[2], issued(key));
    assert.deepEqual((await send(swap + '?extra=1', 'POST', headers))[2], []);
    assert.deepEqual((await send(swap, 'GET', headers))[2], []);
    assert.deepEqual((await send(swap, 'POST', { ...headers, 'x-denied': '1' }))[2], []);
  }
  assert.deepEqual((await send('/api/auth/workspace', 'POST', { 'x-wrong': '1' }))[2], []);
  assert.deepEqual(await send(session, 'GET', support), [200, 'api:' + opsCookie, []]);
  assert.deepEqual(await send(session, 'POST', support), [
    201,
    '/auth/session',
    [opsCookie + '; Path=/; Max-Age=900' + attrs],
  ]);
  assert.deepEqual(await send(session, 'DELETE', support), [
    204,
    '',
    [ops + '=; Path=/; Max-Age=0' + attrs],
  ]);
  assert.deepEqual(await send(session, 'GET', { cookie: all }), [
    200,
    'api:' + name + '=' + id,
    [],
  ]);
  assert.deepEqual(await send(session, 'GET', { ...doctor, cookie: all }), [
    200,
    'api:' + staff + '=' + id,
    [],
  ]);
  assert.deepEqual(await send(session, 'GET', { ...support, cookie: both }), [200, 'api:', []]);
  for (const portal of ['', 'staff', 'patient,clinician']) {
    assert.deepEqual(
      await send(session, 'GET', { 'x-careflow-portal': portal, cookie: both }),
      [200, 'api:', []],
    );
    assert.deepEqual(await send(session, 'POST', { 'x-careflow-portal': portal }), [
      201,
      '/auth/session',
      [],
    ]);
  }
  for (const value of [
    staff + '=' + id,
    '__Host-careflow-preview=' + id,
    'sid=' + id,
    name + '=bad',
    'prefix' + name + '=' + id,
    name + '=' + id + 'x',
  ]) {
    assert.deepEqual(await send(session, 'GET', { cookie: value }), [200, 'api:', []]);
  }
  for (const path of [
    '/patient',
    '/patient/?clinic=south',
    '/clinician?week=2028-01-03',
    '/clinician/',
    '/support',
    '/support/?clinic=south',
    '/app',
    '/app/patient',
    '/portraits/practitioners.webp',
    ...(split
      ? ['/assets/patient-x.js', '/assets/clinician-x.js', '/assets/support-x.css']
      : ['/assets/site.js']),
    '/api/../app/patient',
  ]) {
    const owner = split && /^\/(?:assets\/)?(support|clinician)/.exec(path)?.[1];
    assert.deepEqual(await send(path, 'GET', { cookie }), [200, (owner || 'web') + ':', []]);
  }
  if (split) assert.equal((await send('/assets/site.js', 'GET', { cookie }))[0], 404);
  for (const path of ['/patients', '/clinician/availability', '/appointments']) {
    assert.deepEqual(await send(path, 'GET', { cookie }), [200, 'api:', []]);
  }
  assert.deepEqual(await send('/app/clinician?clinic=south', 'GET', { cookie }), [
    308,
    '/clinician?clinic=south',
    [],
  ]);
  assert.deepEqual(await send('/api/clinician/availability', 'GET', doctor), [
    200,
    'api:' + staff + '=' + id,
    [],
  ]);
  assert.deepEqual(await send('/docs', 'GET', { cookie }), [200, 'api:', []]);
  assert.deepEqual(await send('/api/patients', 'POST'), [201, '/patients', []]);
  assert.deepEqual(await send(session, 'POST', { 'x-bad': '1' }), [201, '/auth/session', []]);
  assert.deepEqual(await send(session, 'POST', { 'x-denied': '1' }), [401, 'denied', []]);
  const [mismatch] = await send(session, 'GET', { host: 'pr-44.preview.example.test', cookie });
  assert.equal(mismatch, 421);
  for (const headers of [
    { origin: 'https://pr-44.preview.example.test' },
    { 'sec-fetch-site': 'same-site' },
  ]) {
    const [status, , cookies] = await send(session, 'POST', headers);
    assert.equal(status, 403);
    assert.deepEqual(cookies, []);
  }
  console.log('Preview session isolation passed over TLS.');
} finally {
  if (container) run('docker', 'rm', '-f', container);
  rmSync(directory, { recursive: true, force: true });
}
