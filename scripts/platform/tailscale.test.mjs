import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';
const read = (path) => parseAllDocuments(readFileSync(path, 'utf8')).map((d) => d.toJS());
const dir = 'infra/tailscale/ingress';
const routes = read(dir + '/services.yaml');

function check(items) {
  assert.equal(items.length, 5);
  for (const [id, name, number] of [
    ['api', 'careflow-api', 3100],
    ['clinician', 'careflow-clinician', 8080],
    ['web', 'careflow-patient', 8080],
    ['support', 'careflow-support', 8080],
    ['grafana', 'grafana', 3000],
  ]) {
    const host = 'careflow-dev-' + id;
    const item = items.find((r) => r.metadata.name === host);
    assert.equal(item.apiVersion, 'networking.k8s.io/v1');
    assert.equal(item.kind, 'Ingress');
    // No Funnel, custom tags, additional routes or alternate listeners.
    assert.deepEqual(item.metadata, { name: host });
    assert.deepEqual(item.spec, {
      ingressClassName: 'tailscale',
      tls: [{ hosts: [host] }],
      defaultBackend: { service: { name, port: { number } } },
    });
  }
}

test('private Dev ingress routes all three portals separately alongside Grafana and the API', () => {
  assert.deepEqual(readdirSync(dir), ['services.yaml']);
  check(routes);
  for (const patch of [
    (route) => {
      route.metadata.annotations = { 'tailscale.com/funnel': 'true' };
    },
    (route) => {
      route.spec.defaultBackend.service.name = 'prometheus';
    },
    (route) => {
      route.spec.ingressClassName = 'alb';
    },
    (route) => {
      delete route.spec.tls;
    },
  ]) {
    const changed = globalThis.structuredClone(routes);
    patch(changed[0]);
    assert.throws(() => check(changed));
  }
});
test('Argo can reconcile ingress but cannot bootstrap an operator or grant itself RBAC', () => {
  const [project, app] = read('infra/environments/dev/tailscale.yaml');
  assert.equal(app.spec.project, project.metadata.name);
  assert.equal(app.spec.source.path, dir);
  assert.deepEqual(project.spec.sourceRepos, ['https://github.com/GeekEast/nestjs-101.git']);
  assert.equal(app.spec.source.repoURL, project.spec.sourceRepos[0]);
  assert.equal(app.spec.source.targetRevision, 'main');
  assert.deepEqual(project.spec.destinations, [
    { server: 'https://kubernetes.default.svc', namespace: 'careflow' },
  ]);
  assert.deepEqual(app.spec.destination, project.spec.destinations[0]);
  assert.deepEqual(project.spec.namespaceResourceWhitelist, [
    { group: 'networking.k8s.io', kind: 'Ingress' },
  ]);
  assert.deepEqual(project.spec.clusterResourceWhitelist, []);
  assert.deepEqual(app.spec.syncPolicy.automated, { prune: false, selfHeal: true });
});
