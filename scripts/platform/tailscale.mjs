import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAllDocuments } from 'yaml';

// No arguments renders a synthetic identity for CI. Live bootstrap is operator-only.
const [mode, context] = process.argv.slice(2);
const install = mode === 'install';
if (install) {
  assert.equal(process.argv.length, 4);
  assert.match(context, /^arn:aws:eks:ap-southeast-2:\d{12}:cluster\/careflow-sandbox$/);
  assert.ok(
    !process.env.CI && process.env.KUBECONFIG,
    'Use the private operator kubeconfig outside CI',
  );
} else assert.equal(process.argv.length, 2, 'Expected no arguments or install <cluster ARN>');

const clientId = install ? process.env.TS_CLIENT_ID : 'synthetic';
const audience = install ? process.env.TS_AUDIENCE : 'synthetic-audience';
for (const value of [clientId, audience])
  assert.ok(value && !/\s|tskey-/i.test(value), 'Supply federated identifiers only');

const [hash, file] = readFileSync('infra/tailscale/operator.sha256', 'utf8')
  .trim()
  .split(/\s+/);
const version = file.match(/^tailscale-operator-(\d+\.\d+\.\d+)\.tgz$/)?.[1];
assert.ok(version);
const work = mkdtempSync(join(tmpdir(), 'careflow-tailscale-'));
try {
  execFileSync('helm', [
    'pull',
    'tailscale-operator',
    '--repo',
    'https://pkgs.tailscale.com/helmcharts',
    '--version',
    version,
    '--destination',
    work,
  ]);
  // The upstream chart URL may add a timestamp and digest to the archive name.
  const files = readdirSync(work);
  assert.equal(files.length, 1);
  const chart = join(work, files[0]);
  assert.equal(createHash('sha256').update(readFileSync(chart)).digest('hex'), hash);
  const args = [
    'tailscale-operator',
    chart,
    '--namespace',
    'tailscale',
    '-f',
    'infra/tailscale/values.yaml',
    '-f',
    '-',
  ];
  const input = JSON.stringify({ oauth: { clientId, audience } });
  const rendered = execFileSync('helm', ['template', ...args], {
    input,
    encoding: 'utf8',
    maxBuffer: 12 * 1024 * 1024,
  });
  const docs = parseAllDocuments(rendered);
  assert.ok(docs.every((d) => !d.errors.length && d.get('kind') !== 'Secret'));
  const deployment = docs.find((d) => d.get('kind') === 'Deployment').toJS();
  const pod = deployment.spec.template.spec;
  assert.equal(deployment.metadata.namespace, 'tailscale');
  assert.equal(pod.serviceAccountName, 'operator');
  assert.ok(pod.volumes[0].projected.sources[0].serviceAccountToken.audience === audience);
  const container = pod.containers[0];
  const env = Object.fromEntries(container.env.map((e) => [e.name, e.value]));
  assert.ok(env.CLIENT_ID === clientId);
  assert.equal(env.APISERVER_PROXY, 'false');
  assert.equal(env.OPERATOR_INITIAL_TAGS, 'tag:careflow-dev-operator');
  assert.equal(env.PROXY_TAGS, 'tag:careflow-dev');
  assert.match(container.image, /^tailscale\/k8s-operator@sha256:[a-f0-9]{64}$/);
  assert.match(env.PROXY_IMAGE, /^tailscale\/tailscale@sha256:[a-f0-9]{64}$/);
  console.log('Verified chart, pinned images, proxy tags and projected operator identity.');
  if (install) {
    const kube = (...params) =>
      execFileSync('kubectl', ['--context', context, ...params], { encoding: 'utf8' });
    const cluster = JSON.parse(kube('config', 'view', '--minify', '-o', 'json'));
    assert.equal(cluster.contexts[0].context.cluster, context);
    assert.equal(
      kube('get', 'namespace', 'tailscale', '--ignore-not-found', '-o', 'name').trim(),
      '',
      'Review the existing installation first',
    );
    assert.equal(
      kube('get', 'ingressclass', 'tailscale', '--ignore-not-found', '-o', 'name').trim(),
      '',
    );
    execFileSync(
      'helm',
      [
        'install',
        ...args,
        '--kube-context',
        context,
        '--create-namespace',
        '--wait',
        '--timeout',
        '4m',
      ],
      { input, stdio: ['pipe', 'inherit', 'inherit'] },
    );
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
