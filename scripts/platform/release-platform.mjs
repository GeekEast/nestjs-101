import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseAllDocuments } from 'yaml';

const project = 'careflow-dev-release';
const path = 'infra/release-platform';
const read = (file) => readFileSync(file, 'utf8');
const objects = (yaml) => parseAllDocuments(yaml).map((d) => d.toJS());

// Render the same restricted controller grants as the lab in the fixed Dev namespace.
// Separate operator ownership from the Kargo project's GitOps permissions.
export const access = () =>
  read('infra/local/kargo-access.yaml').replaceAll('release-lab', project) +
  '\n---\n' +
  read(path + '/observer-access.yaml');

const template = (...args) =>
  execFileSync('helm', ['template', 'release', path, '-n', project, ...args], {
    encoding: 'utf8',
  });

export function checkReleasePlatform() {
  assert.equal(template().trim(), '');
  const image =
    '123456789012.dkr.ecr.ap-southeast-2.amazonaws.com/careflow-sandbox@sha256:' +
    'a'.repeat(64);
  const yaml = template('--set', 'enabled=true', '--set-string', 'observerImage=' + image);
  const [collector] = objects(template('--set-string', 'collectorImage=' + image));
  const history = collector.spec.template.spec;
  assert.equal(history.serviceAccountName, 'release-collector');
  assert.equal(history.containers[0].image, image);
  assert.deepEqual(history.containers[0].command, [
    'node',
    'scripts/platform/release-collector.mjs',
  ]);
  assert.equal(history.containers[0].securityContext.readOnlyRootFilesystem, true);
  const docs = objects(yaml);
  assert.equal(docs.length, 4);
  assert.ok(docs.every((resource) => resource.metadata.namespace === project));
  const spec = (kind) => docs.find((r) => r.kind === kind).spec;
  assert.deepEqual(spec('ProjectConfig').promotionPolicies, [
    { stageSelector: { name: 'patient' }, autoPromotionEnabled: true },
  ]);
  assert.deepEqual(spec('Warehouse').subscriptions, [
    {
      git: {
        repoURL: 'https://github.com/GeekEast/nestjs-101.git',
        branch: 'dev-candidates/patient',
      },
    },
  ]);
  assert.deepEqual(spec('Stage').promotionTemplate.spec.steps, [
    {
      uses: 'argocd-wait',
      retry: { timeout: '5m' },
      config: {
        apps: [
          { name: 'careflow', namespace: 'argocd', waitFor: ['health', 'sync', 'operation'] },
        ],
      },
    },
  ]);
  const deployment = spec('Deployment');
  assert.equal(deployment.replicas, 1);
  assert.equal(deployment.strategy.type, 'Recreate');
  const pod = deployment.template.spec;
  assert.equal(pod.serviceAccountName, 'release-observer');
  assert.equal(pod.nodeSelector['karpenter.sh/nodepool'], 'careflow-workloads');
  assert.equal(pod.containers[0].image, image);
  assert.equal(pod.containers[0].securityContext.allowPrivilegeEscalation, false);
  const [scope, app] = objects(read(path + '/gitops.yaml'));
  assert.deepEqual(scope.spec.clusterResourceWhitelist, []);
  assert.deepEqual(scope.spec.destinations, [
    { server: 'https://kubernetes.default.svc', namespace: project },
  ]);
  assert.deepEqual(
    scope.spec.namespaceResourceWhitelist,
    ['ProjectConfig', 'Warehouse', 'Stage'].map((kind) => ({ group: 'kargo.akuity.io', kind })),
  );
  assert.equal(app.spec.project, project);
  assert.equal(app.spec.source.path, path);
  assert.equal(app.spec.source.helm.parameters[0].value, 'false');
  assert.equal(app.spec.syncPolicy, undefined);
  const expanded = objects(template('--set', 'enabled=true,allPortals=true'));
  assert.equal(expanded.length, 7);
  for (const portal of ['patient', 'clinician', 'support']) {
    const named = expanded.filter((x) => x.metadata.name === portal);
    assert.equal(named.length, 2);
    assert.equal(
      named.find((x) => x.kind === 'Warehouse').spec.subscriptions[0].git.branch,
      'dev-candidates/' + portal,
    );
    assert.deepEqual(
      named.find((x) => x.kind === 'Stage').spec.promotionTemplate,
      spec('Stage').promotionTemplate,
    );
  }
  return yaml;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === 'access') process.stdout.write(access());
  else checkReleasePlatform();
}
