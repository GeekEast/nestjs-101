import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseAllDocuments } from 'yaml';
import assert from 'node:assert/strict';

const trivy =
  'aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36';
const gitleaks =
  'zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f';
const kubeconform =
  'ghcr.io/yannh/kubeconform:v0.8.0@sha256:faffaf43f95aa6425306e1ab8d6fcad72acb9049158f38e574c085ea1ec0f64e';
// `secrets` stops after the secret scan, which needs no chart, cluster or image.
assert.ok([undefined, 'secrets'].includes(process.argv[2]), 'Unknown mode ' + process.argv[2]);
const work = mkdtempSync(join(tmpdir(), 'careflow-scan-'));
const docker = (args, input) =>
  execFileSync('docker', ['run', '--rm', '-i', ...args], {
    input,
    stdio: ['pipe', 'inherit', 'inherit'],
  });
scan: try {
  // Pass only tracked files to scanning tools. Never mount the Docker socket or user profiles.
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  for (const f of files) {
    assert.ok(lstatSync(f).isFile(), f);
    cpSync(f, join(work, 'src', f));
  }
  const mount = ['-v', join(work, 'src') + ':/source:ro'];
  docker([
    '--network',
    'none',
    ...mount,
    gitleaks,
    'dir',
    '--redact',
    '--no-banner',
    '/source',
  ]);
  if (process.argv[2] === 'secrets') break scan;
  const chart = execFileSync(
    'helm',
    [
      'template',
      'careflow',
      'infra/chart',
      '--set',
      'devTelemetry=true,syncedSecrets=true',
      '--set',
      'queueURL=https://sqs.ap-southeast-2.amazonaws.com/123456789012/careflow-sandbox-activity',
      '--set',
      'image=example.invalid/sandbox@sha256:' + 'a'.repeat(64),
    ],
    { encoding: 'utf8' },
  );
  const operations = execFileSync('helm', ['template', 'operations', 'infra/observe'], {
    encoding: 'utf8',
  });
  const docs = parseAllDocuments(operations);
  const native = docs.filter((d) => d.get('apiVersion') !== 'external-secrets.io/v1');
  const refs = docs.map((d) => d.toJS()).filter((d) => d.kind === 'ExternalSecret');
  const roles = ['api', 'relay', 'worker', 'migrate', 'grafana'];
  assert.equal(refs.length, roles.length);
  for (const role of roles) {
    const ref = refs.find((d) => d.spec.target.name === 'careflow-' + role + '-synced');
    assert.equal(ref.spec.dataFrom[0].extract.key, '/careflow/dev/' + role);
  }
  for (const doc of native) {
    const item = doc.toJS();
    assert.notEqual(item.kind, 'Secret');
    if (item.kind === 'Service') assert.equal(item.spec.type, 'ClusterIP');
    if (item.metadata.name === 'careflow-grafana') {
      const env = item.spec.template.spec.containers[0].env;
      assert.equal(env.find((v) => v.name === 'GF_AUTH_ANONYMOUS_ENABLED').value, 'false');
      assert.equal(
        env.find((v) => v.name === 'GF_SECURITY_ADMIN_PASSWORD').valueFrom.secretKeyRef.name,
        'careflow-grafana-synced',
      );
    }
  }
  const web = execFileSync(
    'helm',
    [
      'template',
      'web',
      'infra/web',
      '--set-string',
      'image=123456789012.dkr.ecr.ap-southeast-2.amazonaws.com/careflow-sandbox@sha256:' +
        'a'.repeat(64),
    ],
    { encoding: 'utf8' },
  );
  for (const document of [...parseAllDocuments(chart), ...parseAllDocuments(web), ...native]) {
    const workload = document.toJS();
    if (!['Job', 'Deployment'].includes(workload?.kind)) continue;
    const pod = workload.spec.template.spec;
    assert.equal(pod.automountServiceAccountToken, false);
    for (const c of [...pod.containers, ...(pod.initContainers ?? [])]) {
      if (roles.slice(0, 4).includes(c.name)) {
        assert.equal(c.envFrom[0].secretRef.name, 'careflow-' + c.name + '-synced');
        const expected =
          c.name === 'migrate'
            ? []
            : [
                { name: 'CAREFLOW_TRACES_URL', value: 'http://tempo:4318/v1/traces' },
                {
                  name: 'CAREFLOW_METRICS_URL',
                  value: 'http://prometheus:9090/api/v1/otlp/v1/metrics',
                },
              ];
        if (c.name === 'api') expected.push({ name: 'CAREFLOW_DEV_SPEECH', value: 'enabled' });
        const byName = (a, b) => a.name.localeCompare(b.name);
        assert.deepEqual(
          (c.env ?? []).filter((v) => v.name.startsWith('CAREFLOW_')).sort(byName),
          expected.sort(byName),
        );
      }
      assert.match(c.image, /@sha256:[a-f0-9]{64}$/);
      assert.equal(c.securityContext.runAsNonRoot, true);
      assert.notEqual(c.securityContext.privileged, true);
      assert.equal(c.securityContext.allowPrivilegeEscalation, false);
      assert.ok(c.securityContext.capabilities.drop.includes('ALL'));
    }
  }
  // The schemas are tracked, so this check downloads nothing. A kind or version without a tracked
  // schema fails here. Copy the missing file from yannh/kubernetes-json-schema.
  docker(
    [
      '--network',
      'none',
      ...mount,
      kubeconform,
      '-strict',
      '-summary',
      '-kubernetes-version',
      '1.36.0',
      '-schema-location',
      '/source/scripts/platform/kubernetes-schemas/{{.NormalizedKubernetesVersion}}-standalone{{.StrictSuffix}}/{{.ResourceKind}}{{.KindSuffix}}.json',
      '-',
    ],
    chart +
      '\n' +
      web +
      '\n---\n' +
      native.map((d) => d.toString().replace(/^---\r?\n/, '')).join('\n---\n'),
  );
  docker([
    ...mount,
    trivy,
    'config',
    '--quiet',
    '--severity',
    'HIGH,CRITICAL',
    '--exit-code',
    '1',
    '/source/infra',
  ]);
  for (const image of ['careflow:preflight', 'careflow-web:preflight']) {
    execFileSync('docker', ['image', 'save', '-o', join(work, 'app.tar'), image]);
    docker([
      '-v',
      work + ':/scan:ro',
      trivy,
      'image',
      '--quiet',
      '--scanners',
      'vuln',
      '--ignore-unfixed',
      '--exit-code',
      '1',
      '--severity',
      'HIGH,CRITICAL',
      '--input',
      '/scan/app.tar',
    ]);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
