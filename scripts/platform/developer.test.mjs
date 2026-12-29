import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { directory, environments } from './directory.mjs';
import { discover, diagnose } from './developer.mjs';

const read = (f) => readFileSync(f, 'utf8');
const config = directory(read);
const fqdn = (name) => name + '.example.ts.net';
const ingress = config.routes.map(({ host, namespace }) => ({
  metadata: { name: host, namespace },
  spec: { ingressClassName: 'tailscale' },
  status: { loadBalancer: { ingress: [{ hostname: fqdn(host) }] } },
}));
const mock = (tool, args) => {
  if (tool === 'tailscale') return JSON.stringify({ BackendState: 'Running', Peer: {} });
  if (tool === 'kubectl') {
    if (args.includes('current-context'))
      return 'arn:aws:eks:ap-southeast-2:123456789012:cluster/careflow-sandbox';
    if (args.includes('ingress'))
      return JSON.stringify({
        items: ingress.filter((i) => args.includes(i.metadata.namespace)),
      });
    return JSON.stringify({ items: [] });
  }
  throw Error('PRIVATE_FAILURE');
};
test('partial discovery works without Kubernetes, Docker or GitHub access and hides raw errors', async () => {
  const r = await discover(config, 'all', () => {
    throw Error('PRIVATE_FAILURE');
  });
  assert.ok(r.links.some((l) => l.url === 'http://127.0.0.1:3100/docs'));
  assert.ok(r.warnings.length);
  assert.doesNotMatch(JSON.stringify(r), /PRIVATE_FAILURE/);
});
test('only declared Dev ingresses are used and unhealthy or missing deployments fail diagnosis', async () => {
  const result = await discover(config, 'dev', mock);
  for (const [name, path] of [
    ['Temporal', '/namespaces/default/workflows'],
    ['Mailpit', '/'],
    ['Support', '/support'],
  ]) {
    const label = 'careflow-dev-' + name.toLowerCase();
    assert(
      result.links.some((l) => l.name === name && l.url === 'https://' + fqdn(label) + path),
    );
  }
  const dashboard = result.links.find((l) => l.name === 'Argo CD');
  const origin = 'https://' + fqdn('careflow-dev-argocd');
  assert.equal(dashboard.url, origin + '/applications');
  assert.equal(dashboard.probe, origin + '/healthz?full=true');
  assert.ok(
    result.links.some((l) => l.url === 'https://' + fqdn('careflow-dev-api') + '/docs'),
  );
  assert.ok(
    result.links.some(
      (l) => l.url === 'https://' + fqdn('careflow-dev-clinician') + '/clinician',
    ),
  );
  assert.ok(
    result.links.some((l) => l.url === 'https://' + fqdn('careflow-dev-web') + '/patient'),
  );
  const checks = await diagnose(result, 'dev', mock, async (url, opts) => {
    assert.equal(opts.redirect, 'manual');
    return { status: url.endsWith('/health/ready') ? 503 : 200 };
  });
  assert.ok(checks.some((c) => c.status === 503 && !c.ok));
  assert.ok(checks.some((c) => c.name === 'careflow-api' && !c.ok));
  for (const portal of ['patient', 'clinician', 'support'])
    assert.ok(checks.some((c) => c.name === 'careflow-' + portal && !c.ok));
  assert.ok(!checks.some((c) => c.name === 'careflow-web'));
});

test('generated host labels track the ingress and cannot contain private DNS names', () => {
  const render = (host) =>
    environments({
      read: (file) => read(file).replaceAll('careflow-dev-api', host),
    });
  assert.match(render('careflow-dev-directory'), /careflow-dev-directory/);
  assert.throws(() => render(fqdn('careflow-dev-api')));
});

test('local discovery only reads matching lab ports bound to loopback', async () => {
  const r = await discover(config, 'local', (tool) => {
    assert.equal(tool, 'docker');
    return [
      'careflow-abc12345 grafana 127.0.0.1:50501->3000/tcp',
      'careflow-abc12345 tempo 0.0.0.0:50502->3200/tcp',
      'careflow-abc12345 prometheus 127.0.0.1:50503->9090/tcp',
      'unrelated grafana 127.0.0.1:50504->3000/tcp',
    ].join('\n');
  });
  assert.deepEqual(
    r.links.filter((l) => l.source !== 'configured').map((l) => l.url),
    ['http://127.0.0.1:50501/d/careflow', 'http://127.0.0.1:50503/'],
  );
});

test('unknown Kubernetes contexts are never queried and matching peers can still supply links', async () => {
  const calls = [];
  const r = await discover(config, 'dev', (tool, args) => {
    calls.push([tool, ...args]);
    if (tool === 'tailscale')
      return JSON.stringify({
        BackendState: 'Running',
        Peer: { web: { DNSName: fqdn('careflow-dev-web') + '.' } },
      });
    return 'other-cluster';
  });
  assert.deepEqual(calls.at(-1), ['kubectl', 'config', 'current-context']);
  assert.equal(r.links.length, 2);
  assert.equal(r.links[0].source, 'tailscale');
  assert.equal(r.missing.length, 5);
});

test('the Argo namespace can fail independently without losing Grafana or accepting a lookalike', async () => {
  const result = await discover(config, 'dev', (tool, args) => {
    if (args.includes('argocd')) throw Error('PRIVATE_FAILURE');
    if (args.includes('ingress')) return JSON.stringify({ items: ingress });
    return mock(tool, args);
  });
  assert.deepEqual(result.missing, ['careflow-dev-argocd']);
  assert.ok(result.links.some((l) => l.name === 'Grafana'));
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_FAILURE/);
});

test('reject off-tailnet addresses, redirects and timeout responses', async () => {
  const r = await discover(config, 'dev', (tool, args) =>
    mock(tool, args).replaceAll(
      'careflow-dev-web.example.ts.net',
      'careflow-dev-web.example.ts.net.invalid',
    ),
  );
  assert.deepEqual(r.missing, ['careflow-dev-web']);
  const checks = await diagnose(r, 'dev', mock, async (url) => {
    if (url.endsWith('/docs')) throw Object.assign(Error('private'), { name: 'TimeoutError' });
    return { status: 302 };
  });
  assert.ok(checks.some((c) => c.status === 'timeout' && !c.ok));
  assert.ok(checks.some((c) => c.status === 302 && !c.ok));
  assert.doesNotMatch(JSON.stringify({ r, checks }), /123456789012|\.invalid/);
});
