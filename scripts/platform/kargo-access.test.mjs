import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, parseAllDocuments } from 'yaml';
import { verifyKargoAccess } from './release-controllers.mjs';

test('the release lab binds Kargo to a single project and read-only Argo applications', () => {
  const config = parse(readFileSync('infra/local/kargo-values.yaml', 'utf8'));
  assert.equal(config.rbac.installClusterRoleBindings, false);
  assert.equal(config.argocd.dataPlane.kargoController.install, false);
  assert.equal(config.controller.serviceAccount.clusterWideSecretReadingEnabled, false);
  for (const item of [
    'api',
    'managementController',
    'garbageCollector',
    'externalWebhooksServer',
  ])
    assert.equal(config[item].enabled, false);
  const objects = parseAllDocuments(readFileSync('infra/local/kargo-access.yaml', 'utf8')).map(
    (d) => d.toJS(),
  );
  const bindings = objects.filter((o) => o.kind.endsWith('Binding'));
  for (const binding of bindings) {
    const { namespace } = binding.metadata;
    assert.ok(!namespace || ['release-lab', 'argocd'].includes(namespace));
    const { kind, name } = binding.roleRef;
    if (namespace === 'release-lab') {
      assert.ok(['kargo-controller', 'kargo-controller-read-secrets'].includes(name));
      continue;
    }
    const role = objects.find(
      (o) => o.kind === kind && o.metadata.name === name && o.metadata.namespace === namespace,
    );
    for (const rule of role.rules) {
      if (namespace === 'argocd') assert.deepEqual(rule.resources, ['applications']);
      assert.ok(
        !rule.resources.some((r) =>
          ['*', 'secrets', 'rolebindings', 'clusterrolebindings'].includes(r),
        ),
      );
      for (const verb of rule.verbs) {
        if (verb === 'create') {
          assert.deepEqual(rule.resources, ['subjectaccessreviews']);
          assert.deepEqual(
            binding.subjects.map((s) => s.name),
            ['kargo-webhooks-server'],
          );
        } else assert.ok(['get', 'list', 'watch'].includes(verb));
      }
    }
  }
});

test('authorization errors, missing bindings and excess grants are never accepted as denials', () => {
  for (const answer of ['no - RBAC: role not found', '', 'timeout']) {
    const failure = Object.assign(Error('unverified'), { status: 1, stdout: answer });
    assert.throws(
      () =>
        verifyKargoAccess({
          get() {
            throw failure;
          },
        }),
      /unverified/,
    );
  }
  assert.throws(() => verifyKargoAccess({ get: () => 'yes' }), /get secrets/);
});
