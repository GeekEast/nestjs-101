import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { provision } from './database.mjs';

const { database, owner_secret, cluster, region } = JSON.parse(readFileSync(0, 'utf8'));
const context = process.argv[2];
if (
  cluster !== 'careflow-sandbox' ||
  !/^arn:aws:secretsmanager:[\w-]+:\d+:secret:/.test(owner_secret) ||
  context !==
    'arn:aws:eks:' + region + ':' + owner_secret.split(':')[4] + ':cluster/' + cluster ||
  !/^[\w.-]+\.rds\.amazonaws\.com$/.test(database)
)
  throw new Error('Specify the exact sandbox cluster ARN');
const kube = (args, input) =>
  execFileSync('kubectl', ['--context', context, '-n', 'careflow', ...args], {
    input,
    stdio: ['pipe', 'inherit', 'inherit'],
  });
const ca = await globalThis.fetch(
  'https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem',
  {
    signal: globalThis.AbortSignal.timeout(15000),
  },
);
if (!ca.ok) throw new Error('Could not load RDS certificates');
const bundle = await ca.text();
if (!bundle.includes('BEGIN CERTIFICATE')) throw new Error('Expected CA bundle');
kube(
  ['create', '-f', '-'],
  JSON.stringify({
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: 'careflow-rds-ca' },
    data: { 'global-bundle.pem': bundle },
  }),
);
const owner = JSON.parse(
  execFileSync(
    'aws',
    [
      'secretsmanager',
      'get-secret-value',
      '--region',
      region,
      '--secret-id',
      owner_secret,
      '--query',
      'SecretString',
      '--output',
      'text',
      '--no-cli-pager',
    ],
    { encoding: 'utf8' },
  ),
);
provision(kube, database, owner.username, owner.password);
