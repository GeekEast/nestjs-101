// Operator-owned installation. Both kind and Dev use the same namespace Role.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import assert from 'node:assert/strict';
import { portals } from '../ci/components.mjs';
import { analysisTemplate } from './patient-rollout.mjs';

const name = 'argo-rollouts';
const image = 'quay.io/argoproj/argo-rollouts:v1.11.0';
const rbac = 'rbac.authorization.k8s.io/v1';
const view = ['get', 'list', 'watch'];
const write = [...view, 'patch', 'update'];
const manage = [...write, 'create', 'delete'];
const rule = (group, resources, verbs, resourceNames) => ({
  apiGroups: [group],
  resources,
  verbs,
  resourceNames,
});

export function access(namespace) {
  const metadata = { namespace, name };
  const services = portals.flatMap((portal) => [
    'careflow-' + portal,
    portal + '-candidate',
    portal + '-warmup',
  ]);
  return [
    { apiVersion: 'v1', kind: 'ServiceAccount', metadata },
    {
      apiVersion: rbac,
      kind: 'Role',
      metadata,
      rules: [
        rule('argoproj.io', ['rollouts', 'rollouts/status', 'rollouts/finalizers'], write),
        rule(
          'argoproj.io',
          ['analysisruns', 'analysisruns/finalizers', 'experiments', 'experiments/finalizers'],
          manage,
        ),
        rule('argoproj.io', ['analysistemplates'], view),
        rule('apps', ['replicasets'], manage),
        rule('apps', ['deployments'], view),
        rule('', ['pods', 'services', 'podtemplates'], view),
        rule('', ['services'], ['patch'], services),
        rule('', ['events'], ['create', 'update', 'patch']),
        rule('', ['configmaps'], view, [
          'argo-rollouts-config',
          'argo-rollouts-notification-configmap',
        ]),
        rule('', ['secrets'], view, ['argo-rollouts-notification-secret']),
        rule('coordination.k8s.io', ['leases'], ['get', 'create', 'update']),
        rule('networking.k8s.io', ['ingresses'], view),
        rule('batch', ['jobs'], manage),
      ],
    },
    {
      apiVersion: rbac,
      kind: 'RoleBinding',
      metadata,
      roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name },
      subjects: [{ kind: 'ServiceAccount', name, namespace }],
    },
  ];
}

export function installation(namespace) {
  assert.ok(['default', 'careflow'].includes(namespace));
  const bytes = execFileSync(
    process.platform === 'win32' ? 'curl.exe' : 'curl',
    [
      '-fsSL',
      '--retry',
      '3',
      'https://github.com/argoproj/argo-rollouts/releases/download/v1.11.0/install.yaml',
    ],
    { maxBuffer: 8 * 1024 * 1024 },
  );
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '8ba1b15e22b4d1a38b12893af295fa803a925ac456aac8dda97f7149fdddcffc',
  );
  const docs = bytes.toString().split(/^---\s*$/m);
  const crds = docs.filter(
    (doc) =>
      doc.includes('\nkind: CustomResourceDefinition\n') &&
      !doc.includes('name: clusteranalysistemplates.argoproj.io'),
  );
  assert.equal(crds.length, 4);
  const controller = parse(docs.find((doc) => doc.includes('\nkind: Deployment\n')));
  assert.equal(controller.metadata.name, name);
  controller.metadata.namespace = namespace;
  const container = controller.spec.template.spec.containers[0];
  assert.equal(container.image, image);
  container.image += '@sha256:33929dffd2f74bb328e16b0575c821a5afcee0c032465145b6ffd2ba491212fb';
  container.args = ['--namespaced'];
  container.resources.requests = { cpu: '50m', memory: '96Mi' };
  container.resources.limits.memory = '384Mi';
  return [
    ...crds,
    ...[
      ...access(namespace),
      {
        apiVersion: 'v1',
        kind: 'ConfigMap',
        metadata: { name: 'argo-rollouts-config', namespace },
      },
      controller,
    ].map((x) => JSON.stringify(x)),
  ].join('\n---\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { repository } = JSON.parse(readFileSync(0, 'utf8'));
  assert.match(
    repository,
    /^\d{12}\.dkr\.ecr\.ap-southeast-2\.amazonaws\.com\/careflow-sandbox$/,
  );
  const { digest } = JSON.parse(readFileSync('infra/environments/dev/release.json', 'utf8'));
  assert.match(digest, /^sha256:[a-f0-9]{64}$/);
  const probes = portals.map((portal) => {
    const t = analysisTemplate(portal, repository + '@' + digest);
    t.metadata.namespace = 'careflow';
    return JSON.stringify(t);
  });
  process.stdout.write([installation('careflow'), ...probes].join('\n---\n') + '\n');
}
