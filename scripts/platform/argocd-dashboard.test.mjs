import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';

const read = (name) =>
  parseAllDocuments(readFileSync('infra/argocd-dashboard/' + name + '.yaml', 'utf8')).map(
    (doc) => {
      assert.deepEqual(doc.errors, []);
      const item = doc.toJS();
      assert.equal(item.metadata.namespace, 'argocd');
      return item;
    },
  );

test('dashboard bootstrap disables admin, anonymous access and default project deployments', () => {
  const items = read('access');
  const [project, cm, rbac] = items;
  assert.deepEqual(
    items.map((i) => i.metadata.name),
    ['default', 'argocd-cm', 'argocd-rbac-cm'],
  );
  assert.deepEqual(project.spec, {
    sourceRepos: [],
    destinations: [],
    clusterResourceWhitelist: [],
    namespaceResourceBlacklist: [{ group: '*', kind: '*' }],
  });
  assert.deepEqual(cm.data, {
    'admin.enabled': 'false',
    'users.anonymous.enabled': 'false',
    'exec.enabled': 'false',
    'accounts.viewer': 'login',
    'users.session.duration': '1h',
  });
  assert.deepEqual(rbac.data, {
    'policy.default': '',
    'policy.csv':
      'p, viewer, applications, get, careflow-*/*, allow\np, viewer, projects, get, careflow-*, allow',
  });
});

test('the Core server reads its own namespace without a write verb or cluster binding', () => {
  const items = read('server');
  assert.deepEqual(
    items.map((i) => i.kind),
    ['ServiceAccount', 'Role', 'RoleBinding', 'NetworkPolicy', 'Service', 'Deployment'],
  );
  const [sa, role, binding, , , deployment] = items;
  assert.equal(sa.metadata.name, 'argocd-server');
  assert.equal(role.metadata.name, sa.metadata.name);
  assert.deepEqual(binding.roleRef, {
    apiGroup: 'rbac.authorization.k8s.io',
    kind: 'Role',
    name: role.metadata.name,
  });
  assert.deepEqual(binding.subjects, [
    { kind: 'ServiceAccount', name: sa.metadata.name, namespace: 'argocd' },
  ]);
  assert.deepEqual(role.rules, [
    { apiGroups: [''], resources: ['configmaps', 'secrets'], verbs: ['get', 'list', 'watch'] },
    {
      apiGroups: ['argoproj.io'],
      resources: ['applications', 'applicationsets', 'appprojects'],
      verbs: ['get', 'list', 'watch'],
    },
  ]);
  const pod = deployment.spec.template.spec;
  assert.equal(pod.serviceAccountName, sa.metadata.name);
  assert.equal(pod.containers.length, 1);
  const [server] = pod.containers;
  assert.deepEqual(server.args, ['/usr/local/bin/argocd-server']);
  assert.deepEqual(
    server.env.map((e) => e.name),
    ['REDIS_PASSWORD'],
  );
  assert.match(server.image, /^quay\.io\/argoproj\/argocd:v[\d.]+@sha256:[a-f0-9]{64}$/);
  assert.ok(readFileSync('scripts/platform/argo-core.mjs', 'utf8').includes(server.image));
});

test('only the named Tailscale ingress proxy reaches the TLS ClusterIP', () => {
  const host = 'careflow-dev-argocd';
  const routes = read('ingress');
  assert.equal(routes.length, 1);
  assert.deepEqual(routes[0].metadata, { name: host, namespace: 'argocd' });
  assert.deepEqual(routes[0].spec, {
    ingressClassName: 'tailscale',
    tls: [{ hosts: [host] }],
    defaultBackend: { service: { name: 'argocd-server', port: { name: 'https' } } },
  });
  const [, , , policy, service, deployment] = read('server');
  const labels = { 'app.kubernetes.io/name': 'argocd-server' };
  assert.deepEqual(deployment.spec.template.metadata.labels, labels);
  assert.deepEqual(service.spec, {
    type: 'ClusterIP',
    selector: labels,
    ports: [{ name: 'https', port: 8080, targetPort: 8080 }],
  });
  assert.deepEqual(policy.spec, {
    podSelector: { matchLabels: labels },
    policyTypes: ['Ingress'],
    ingress: [
      {
        ports: [{ protocol: 'TCP', port: 8080 }],
        from: [
          {
            namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'tailscale' } },
            podSelector: {
              matchLabels: {
                'tailscale.com/managed': 'true',
                'tailscale.com/parent-resource': host,
                'tailscale.com/parent-resource-ns': 'argocd',
                'tailscale.com/parent-resource-type': 'ingress',
              },
            },
          },
        ],
      },
    ],
  });
});
