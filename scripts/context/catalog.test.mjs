import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalog, diagram } from './catalog.mjs';
import { eligible } from './semantic.mjs';

function repo(replace = (s) => s) {
  const read = (file) => replace(readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), file);
  const files = JSON.parse(read('tsconfig.json')).references.map(
    (r) => r.path.replace(/^\.\//, '') + '/package.json',
  );
  return { read, files };
}
test('the directory covers shipping workspaces and the REST relationship', () => {
  const graph = diagram(repo());
  assert.match(graph, /careflow-web/);
  assert.match(graph, /consumes/);
  assert.match(graph, /provides/);
  assert.match(graph, /careflow-postgres/);
  assert.ok(eligible('apps/web/catalog-info.yaml'));
  assert.ok(eligible('infra/tailscale/ingress/services.yaml'));
  assert.ok(eligible('infra/argocd-dashboard/ingress.yaml'));
  assert.ok(eligible('infra/workflows/ingress.yaml'));
  assert.ok(!eligible('docs/generated/environments.md'));
});
test('reject omitted workspaces, duplicates, invalid owners and dangling references', () => {
  const missing = repo();
  missing.files.push('apps/admin/package.json');
  assert.throws(() => catalog(missing), /apps\/admin/);
  for (const [find, replacement, error] of [
    ['careflow-sqs', 'careflow-postgres', /duplicate/i],
    ['group:careflow-maintainers', 'group:missing', /group:missing/],
    ['resource:careflow-sqs', 'resource:missing', /resource:missing/],
    ['providesApis: [careflow-rest]', 'providesApis: []', /provider/],
    ['lifecycle: experimental', 'lifecycle: ""', /lifecycle/],
  ]) {
    const broken = repo((s, f) =>
      f ===
      (find === 'careflow-sqs' ? 'infra/catalog/resources.yaml' : 'apps/api/catalog-info.yaml')
        ? s.replace(find, replacement)
        : s,
    );
    assert.throws(() => catalog(broken), error);
  }
});

test('reject ambiguous ownership, cyclic dependencies and inconsistent release roles', () => {
  assert.throws(
    () =>
      catalog(
        repo((text, file) =>
          file === 'apps/api/catalog-info.yaml'
            ? text.replace('deployments: api,', 'deployments: api,support,')
            : text,
        ),
      ),
    /Duplicate process role/,
  );
  for (const [from, to, error] of [
    ['consumesApis: [careflow-rest]', 'providesApis: [careflow-rest]', /multiple providers/],
    [
      'consumesApis: [careflow-rest]',
      'dependsOn: [component:careflow-web]',
      /Cyclic dependency/,
    ],
    [
      'portals: patient,clinician,support',
      'portals: patient,clinician',
      /Expected all standalone/,
    ],
  ]) {
    assert.throws(
      () =>
        catalog(
          repo((text, file) =>
            file === 'apps/web/catalog-info.yaml' ? text.replace(from, to) : text,
          ),
        ),
      error,
    );
  }
});
