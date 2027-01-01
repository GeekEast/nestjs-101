// Install only in the disposable kind harness. Render the official charts locally.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { access, checkReleasePlatform } from './release-platform.mjs';
import { installation } from './rollout-controller.mjs';
import { until } from './drills.mjs';

const images = {
  'ghcr.io/akuity/kargo:v1.12.10':
    '7a6105a207a1efb19a78622b2570fc9ce0c239dd0901425aa9681ba466994053',
  'quay.io/jetstack/cert-manager-controller:v1.22.0':
    'cf1702d844d598bb53e8a4dd4effe4f841b3794859283f82fb8f450dd0e46802',
  'quay.io/jetstack/cert-manager-webhook:v1.22.0':
    '22153db422d5069ee492b77d62891e4b8b9ab9dd11f18eaee0ff24d4af89ee5b',
  'quay.io/jetstack/cert-manager-cainjector:v1.22.0':
    'bdadc8b553f396f148ad62586b573f8faf47a1e4fc4891114374e1ac387aa7ca',
};
function verify(data, hash) {
  assert.equal(createHash('sha256').update(data).digest('hex'), hash);
  return data;
}
function download(path, hash) {
  const data = execFileSync(
    process.platform === 'win32' ? 'curl.exe' : 'curl',
    ['-fsSL', '--retry', '3', 'https://github.com/' + path],
    { maxBuffer: 8 * 1024 * 1024 },
  );
  return verify(data, hash).toString();
}
export async function installControllers({ work, kube, run, get }) {
  function apply(namespace, yaml) {
    for (const [name, digest] of Object.entries(images))
      yaml = yaml.replaceAll(name, name + '@sha256:' + digest);
    if (namespace !== 'cert-manager') kube(['create', 'namespace', namespace]);
    kube(['apply', '--server-side', '-f', '-'], yaml);
  }
  const ready = (ns) =>
    until(
      ns + ' deployments ready',
      () => {
        const items = JSON.parse(get('-n', ns, 'get', 'deployments', '-o', 'json')).items;
        return (
          items.length > 0 &&
          items.every((d) => d.status?.availableReplicas === d.spec.replicas)
        );
      },
      180,
    );
  apply(
    'cert-manager',
    download(
      'cert-manager/cert-manager/releases/download/v1.22.0/cert-manager.yaml',
      '31988d40b809e2a07393c3fbcb954601bc262fb50e2c6bfb394f8acf57a348fd',
    ),
  );
  kube(['apply', '--server-side', '-f', '-'], installation('default'));
  const chart = join(work, 'kargo-1.12.10.tgz');
  run('helm', [
    'pull',
    'oci://ghcr.io/akuity/kargo-charts/kargo',
    '--version',
    '1.12.10',
    '-d',
    work,
  ]);
  verify(
    readFileSync(chart),
    '543883c4ebbeff6675f2b3ac4190ccf6c2ac24f58d8df793665989038db9d6f4',
  );
  const dev = execFileSync(
    'helm',
    [
      'template',
      'kargo',
      chart,
      '-n',
      'kargo',
      '-f',
      'infra/local/kargo-values.yaml',
      '-f',
      'infra/release-platform/controller.yaml',
    ],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
  );
  const controller = Object.keys(images)[0];
  assert.equal(dev.split(controller + '@sha256:' + images[controller]).length, 3);
  assert.equal(dev.split('karpenter.sh/nodepool: careflow-workloads').length, 3);
  assert.match(dev, /MIN_WAREHOUSE_RECONCILIATION_INTERVAL: "30s"/);
  await ready('cert-manager');
  kube(['apply', '--server-side', '-f', 'infra/local/kargo-access.yaml']);
  apply(
    'kargo',
    execFileSync(
      'helm',
      ['template', 'kargo', chart, '-n', 'kargo', '-f', 'infra/local/kargo-values.yaml'],
      { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
    ),
  );
  kube(['rollout', 'status', 'deployment/argo-rollouts', '--timeout=150s']);
  const check = authorizer(get, 'default');
  check('argo-rollouts', 'default', 'list', 'secrets');
  check('argo-rollouts', 'default', 'get', 'secrets/careflow-api');
  check('argo-rollouts', 'default', 'patch', 'services/careflow-api');
  check('argo-rollouts', 'default', 'patch', 'services/careflow-patient', 'yes');
  check('argo-rollouts', 'argocd', 'create', 'jobs.batch');
  await ready('kargo');
}

// Check the authorizer, including grants from other bindings. An API error
// is not proof of a denial.
function authorizer(get, home) {
  return function check(account, namespace, verb, resource, expected = 'no') {
    const identity = 'system:serviceaccount:' + home + ':' + account;
    let answer;
    try {
      answer = get(
        'auth',
        'can-i',
        verb,
        resource,
        '-n',
        namespace,
        '--as',
        identity,
        '--as-group=system:serviceaccounts',
        '--as-group=system:serviceaccounts:' + home,
        '--as-group=system:authenticated',
      );
    } catch (error) {
      if (error.status !== 1 || error.stdout?.trim() !== 'no') throw error;
      answer = 'no';
    }
    assert.equal(answer, expected, [identity, namespace, verb, resource].join(' '));
  };
}
export function verifyKargoAccess({ get }) {
  const check = authorizer(get, 'kargo');
  for (const account of ['kargo-controller', 'kargo-webhooks-server']) {
    for (const verb of ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete']) {
      check(account, 'default', verb, 'secrets');
      check(account, 'careflow', verb, 'secrets');
      check(account, 'argocd', verb, 'secrets');
    }
    for (const verb of ['create', 'update', 'patch', 'delete']) {
      check(account, 'argocd', verb, 'applications.argoproj.io');
      check(account, 'default', verb, 'rolebindings');
      check(account, 'release-lab', verb, 'rolebindings');
      check(account, 'careflow', verb, 'deployments.apps');
    }
    check(account, 'default', 'create', 'clusterrolebindings');
    check(account, 'default', 'create', 'namespaces');
    check(account, 'default', 'create', 'promotions.kargo.akuity.io');
  }
  check('kargo-controller', 'argocd', 'watch', 'applications.argoproj.io', 'yes');
  check('kargo-controller', 'release-lab', 'create', 'promotions.kargo.akuity.io', 'yes');
  console.log('Kargo access verified for the controller and admission webhook');
}

// Use only the harness's explicit kind context. Never install the Dev application.
export function verifyPilot({ kube, get }) {
  kube(['create', 'namespace', 'careflow']);
  kube(['apply', '--server-side', '-f', '-'], access());
  kube(['apply', '--dry-run=server', '-f', 'infra/release-platform/gitops.yaml']);
  kube(['apply', '--dry-run=server', '-f', '-'], checkReleasePlatform());
  const check = authorizer(get, 'careflow-dev-release');
  for (const [ns, verb, resource, expected] of [
    ['careflow', 'list', 'pods', 'yes'],
    ['careflow', 'get', 'jobs.batch/careflow-migrate', 'yes'],
    ['careflow', 'get', 'secrets', 'no'],
    ['careflow', 'create', 'pods', 'no'],
    ['careflow', 'patch', 'deployments.apps', 'no'],
    ['argocd', 'get', 'applications.argoproj.io/careflow', 'yes'],
    ['argocd', 'get', 'applications.argoproj.io/careflow-patient', 'no'],
    ['argocd', 'patch', 'applications.argoproj.io', 'no'],
    ['careflow-dev-release', 'list', 'promotions.kargo.akuity.io', 'yes'],
    ['careflow-dev-release', 'create', 'promotions.kargo.akuity.io', 'no'],
  ]) {
    check('release-observer', ns, verb, resource, expected);
  }
  console.log('Pilot admission and observer access verified in kind');
}
