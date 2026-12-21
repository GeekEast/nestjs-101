import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { provision } from './database.mjs';
import { parse } from 'yaml';

const work = mkdtempSync(join(tmpdir(), 'careflow-'));
const name = 'careflow-' + randomUUID().slice(0, 8);
const env = { ...process.env, KUBECONFIG: join(work, 'config') };
const run = (tool, args, input) =>
  execFileSync(tool, args, {
    env,
    input,
    stdio: [input ? 'pipe' : 'ignore', 'inherit', 'inherit'],
  });
const kube = (args, input) => run('kubectl', ['--context', 'kind-' + name, ...args], input);
const helm = (...args) => run('helm', [...args, '-f', 'infra/local/values.yaml']);
const read = (file) => readFileSync(file, 'utf8');
function secret(name, stringData) {
  kube(
    ['create', '-f', '-'],
    JSON.stringify({ apiVersion: 'v1', kind: 'Secret', metadata: { name }, stringData }),
  );
}

helm('lint', 'infra/chart');
const sandbox = {
  region: 'ap-southeast-2',
  repository: '123456789012.dkr.ecr.ap-southeast-2.amazonaws.com/careflow-sandbox',
  queue: 'https://sqs.ap-southeast-2.amazonaws.com/123456789012/careflow-sandbox-activity',
};
const rendered = execFileSync(
  process.execPath,
  ['scripts/platform/release.mjs', 'a'.repeat(40), 'sha256:' + 'b'.repeat(64)],
  { input: JSON.stringify(sandbox), encoding: 'utf8' },
);
const application = parse(rendered);
run(
  'helm',
  ['lint', 'infra/chart', '-f', '-'],
  JSON.stringify(application.spec.source.helm.valuesObject),
);
try {
  run('kind', [
    'create',
    'cluster',
    '--name',
    name,
    '--kubeconfig',
    env.KUBECONFIG,
    '--wait',
    '120s',
    '--image',
    'kindest/node:v1.35.0@sha256:4613778f3cfcd10e615029370f5786704559103cf27bef934597ba562b269661',
  ]);
  const { postgres, sqs } = parse(read('compose.yaml')).services;
  const password = randomUUID();
  secret('lab-database', { POSTGRES_PASSWORD: password });
  kube(
    ['apply', '-f', '-'],
    read('infra/local/dependencies.yaml')
      .replace('POSTGRES_IMAGE_FROM_COMPOSE', postgres.image)
      .replace('SQS_IMAGE_FROM_COMPOSE', sqs.image),
  );
  run('kind', ['load', 'docker-image', 'careflow:preflight', '--name', name]);
  kube(['wait', '--for=condition=Ready', 'pod/db', 'pod/sqs', '--timeout=180s']);
  provision(kube, 'db', 'postgres', password, true);
  helm('install', 'careflow', 'infra/chart', '--wait', '--timeout', '4m');
  kube(
    ['exec', '-i', 'deploy/careflow-api', '--', 'node', '--input-type=module'],
    read('scripts/platform/probe.mjs'),
  );
  helm('upgrade', 'careflow', 'infra/chart', '--wait', '--timeout', '4m');
  kube(['rollout', 'restart', 'deploy/careflow-api']);
  kube(['rollout', 'status', 'deploy/careflow-api', '--timeout=120s']);
} catch (error) {
  kube(['get', 'pods', '-o', 'wide']);
  kube(['get', 'events', '--field-selector', 'type=Warning']);
  throw error;
} finally {
  run('kind', ['delete', 'cluster', '--name', name, '--kubeconfig', env.KUBECONFIG]);
  rmSync(work, { recursive: true, force: true });
}
