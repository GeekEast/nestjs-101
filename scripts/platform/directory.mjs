import assert from 'node:assert/strict';
import { parse, parseAllDocuments } from 'yaml';

// Stable paths only. The documentation build never consults a developer's network or .env.
const api = [
  ['Swagger', '/docs'],
  ['OpenAPI', '/docs-json'],
];
const web = ['Web', '/'];
const grafana = ['Grafana', '/d/careflow', '/api/health'];
const endpoints = {
  'careflow-web': [web, ['Patient', '/patient']],
  'careflow-api': [...api, ['API readiness', '/health/ready']],
  grafana: [grafana],
  'careflow-temporal-ui': [['Temporal', '/namespaces/default/workflows', '/']],
  'careflow-mailpit': [['Mailpit', '/', '/readyz']],
  'argocd-server': [['Argo CD', '/applications', '/healthz?full=true']],
};

export function directory(read) {
  const routes = [
    'infra/tailscale/ingress/services.yaml',
    'infra/argocd-dashboard/ingress.yaml',
    'infra/workflows/ingress.yaml',
  ].flatMap((file) =>
    parseAllDocuments(read(file)).map((doc) => {
      if (doc.errors.length) throw doc.errors[0];
      const { kind, metadata, spec } = doc.toJS();
      const service = spec.defaultBackend.service.name;
      const host = spec.tls[0].hosts[0];
      assert.equal(kind, 'Ingress');
      assert.equal(spec.ingressClassName, 'tailscale');
      assert.match(host, /^careflow-dev-[a-z0-9-]+$/);
      assert.ok(Object.hasOwn(endpoints, service), 'Register links for ' + service);
      return {
        name: metadata.name,
        namespace: metadata.namespace ?? 'careflow',
        host,
        service,
        links:
          host === 'careflow-dev-clinician'
            ? [['Clinician', '/clinician']]
            : endpoints[service],
      };
    }),
  );
  assert.deepEqual(
    routes.map((r) => r.service).sort(),
    [...Object.keys(endpoints), 'careflow-web'].sort(),
    'Review the Dev ingress directory',
  );
  assert.equal(
    new Set(routes.map((r) => r.host)).size,
    routes.length,
    'Duplicate Dev hostname',
  );
  const apiPort = Number(read('.env.example').match(/^PORT=(\d+)\s*$/m)?.[1]);
  assert.ok(apiPort > 0 && apiPort <= 65535, 'Declare the local API port');
  const { services } = parse(read('infra/observe/compose.yaml'));
  const observe = Object.entries({
    grafana,
    prometheus: ['Prometheus', '/', '/-/ready'],
    tempo: ['Tempo', '/ready'],
  }).map(([service, link]) => {
    const binding = services[service].ports[0];
    assert.match(binding, /^127\.0\.0\.1::\d+$/);
    return { service, link, port: binding.split(':').at(-1) };
  });
  return { routes, apiPort, webPort: 5173, web, api, observe };
}

export function environments({ read }) {
  const config = directory(read);
  const local = ([name, path], port) => '[' + name + '](http://127.0.0.1:' + port + path + ')';
  return [
    '# Environment directory',
    '',
    'Run **`pnpm dev:links`** for current URLs or **`pnpm dev:doctor`** to check Dev. [Options and recovery](../runbooks/developer.md) · [Software catalog](software-catalog.md) · [Dependency graph](system-dependencies.md)',
    '',
    '## Dev over Tailscale',
    '',
    'Connect your enrolled device. Use the discovered HTTPS names with their full DNS suffix. [App ingress](../../infra/tailscale/ingress/services.yaml) · [Argo CD dashboard](../runbooks/argocd-dashboard.md) · [Enrollment](../runbooks/tailscale.md)',
    '',
    '| Service | Private host label | Path |',
    '|---|---|---|',
    ...config.routes.flatMap(({ host, links }) =>
      links.map(([name, path]) => '| ' + name + ' | `' + host + '` | `' + path + '` |'),
    ),
    '',
    '## Local',
    '',
    'Start `pnpm lab` and `pnpm dev:web` in separate terminals. Defaults are ' +
      [
        local(config.web, config.webPort),
        ...config.api.map((l) => local(l, config.apiPort)),
      ].join(' · ') +
      '.',
    '',
    'The [observation lab](../../infra/observe/compose.yaml) assigns loopback ports at runtime. Run `pnpm dev:links --env local` while it is active.',
    '',
    '| Service | Container port | Path |',
    '|---|---|---|',
    ...config.observe.map(
      ({ link, port }) => '| ' + link[0] + ' | ' + port + ' | `' + link[1] + '` |',
    ),
    '',
    '## PR previews',
    '',
    'Use `pnpm dev:links --env preview` or the [published PR comment](../runbooks/private-previews.md) for Patient, Clinician, Web and Swagger. Keep Tailscale connected. Publication can precede readiness.',
    '',
    '## Operations',
    '',
    '[GitHub Actions](https://github.com/GeekEast/nestjs-101/actions) · [Tailscale admin](https://login.tailscale.com/admin) · [AWS Console](https://console.aws.amazon.com/) · [GitOps](../runbooks/dev-delivery.md) · [Port forwarding](../runbooks/developer.md#recovery)',
  ].join('\n');
}
