// Dev operator only. Keep key material in memory, out of kubectl argv and Git.
import { spawnSync } from 'node:child_process';
import { randomBytes, X509Certificate, createPrivateKey } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import {
  SecretsManagerClient,
  DescribeSecretCommand,
  GetSecretValueCommand,
  PutSecretValueCommand,
  UpdateSecretVersionStageCommand,
} from '@aws-sdk/client-secrets-manager';

const host = 'careflow-livekit.careflow-media.svc';
const region = 'ap-southeast-2';
function check(ok) {
  if (!ok) throw Error('Dev media precondition failed');
}
function pipe(tool, args, input) {
  const result = spawnSync(tool, args, {
    input,
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  });
  check(result.status === 0);
  return result.stdout;
}

export function generate() {
  const pair = pipe('openssl', [
    'req',
    '-newkey',
    'ec',
    '-pkeyopt',
    'ec_paramgen_curve:prime256v1',
    '-nodes',
    '-x509',
    '-keyout',
    '-',
    '-days',
    '180',
    '-subj',
    '/CN=' + host,
    '-addext',
    'subjectAltName=DNS:' + host,
    '-addext',
    'basicConstraints=critical,CA:FALSE',
    '-addext',
    'extendedKeyUsage=serverAuth',
  ]);
  const split = pair.indexOf('-----BEGIN CERTIFICATE-----');
  check(split > 0);
  const cert = pair.slice(split);
  const pem = pair.slice(0, split);
  return {
    key: randomBytes(16).toString('hex'),
    secret: randomBytes(32).toString('hex'),
    cert,
    pem,
  };
}

export function projectMedia(material, signal) {
  const { key, secret, cert, pem } = material;
  check(/^[a-f0-9]{32}$/.test(key) && /^[a-f0-9]{64}$/.test(secret));
  const leaf = new X509Certificate(cert);
  check(
    !leaf.ca &&
      leaf.checkHost(host) === host &&
      leaf.checkPrivateKey(createPrivateKey(pem)) &&
      leaf.verify(leaf.publicKey) &&
      Date.parse(leaf.validTo) > Date.now() + 86400000,
  );
  check(/^careflow-dev-rtc\.[a-z0-9-]+\.ts\.net$/.test(signal));
  return {
    server: { keys: key + ': ' + secret, 'tls.crt': leaf.toString(), 'tls.key': pem },
    api: {
      VIDEO_PROVIDER: 'livekit',
      LIVEKIT_API_URL: 'https://' + host + ':8443',
      LIVEKIT_WS_URL: 'wss://' + signal,
      LIVEKIT_API_KEY: key,
      LIVEKIT_API_SECRET: secret,
      LIVEKIT_CERT: leaf.toString(),
      NODE_EXTRA_CA_CERTS: '/trust/livekit.pem',
    },
  };
}

export function updateFields(current, api, disable) {
  check(current.JWT_SECRET && current.DATABASE_URL);
  const next = { ...current };
  for (const [key, value] of Object.entries(api)) {
    check(disable ? current[key] === value : !(key in current) || current[key] === value);
    if (disable) delete next[key];
    else next[key] = value;
  }
  return next;
}

async function operate(mode, ctx) {
  const project = ctx?.match(
    /^arn:aws:eks:ap-southeast-2:(\d{12}):cluster\/careflow-sandbox$/,
  )?.[1];
  check(
    !process.env.CI &&
      project &&
      ['prepare', 'enable', 'disable', 'verify'].includes(mode) &&
      process.env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS === 'true',
  );
  const kube = (ns, ...args) => ['--context', ctx, '-n', ns, ...args];
  const get = (ns, ...args) =>
    JSON.parse(pipe('kubectl', kube(ns, 'get', ...args, '-o', 'json')));
  const media = 'careflow-media';
  const deployment = get(media, 'deployment', 'careflow-livekit');
  const signal = get(media, 'ingress', 'careflow-dev-rtc').status.loadBalancer.ingress[0]
    .hostname;
  const client = new SecretsManagerClient({ region });
  const send = (cmd) => client.send(cmd);
  async function describe(role) {
    const name = '/careflow/dev/' + role;
    const meta = await send(new DescribeSecretCommand({ SecretId: name }));
    check(
      !meta.DeletedDate &&
        meta.Name === name &&
        meta.ARN.startsWith(
          'arn:aws:secretsmanager:' + region + ':' + project + ':secret:' + name + '-',
        ),
    );
    return meta;
  }
  const meta = await describe('livekit');
  const read = (SecretId) =>
    send(new GetSecretValueCommand({ SecretId, VersionStage: 'AWSCURRENT' }));
  if (!Object.keys(meta.VersionIdsToStages ?? {}).length) {
    check(mode === 'prepare' && deployment.spec.replicas === 0);
    const material = generate();
    projectMedia(material, signal);
    await send(
      new PutSecretValueCommand({ SecretId: meta.ARN, SecretString: JSON.stringify(material) }),
    );
  }
  const { api, server } = projectMedia(JSON.parse((await read(meta.ARN)).SecretString), signal);
  const encoded = (fields) =>
    Object.fromEntries(
      Object.entries(fields).map(([k, v]) => [k, Buffer.from(v).toString('base64')]),
    );
  const name = 'careflow-livekit';
  if (mode === 'prepare') {
    check(deployment.spec.replicas === 0);
    if (
      !pipe(
        'kubectl',
        kube(media, 'get', 'secret', name, '--ignore-not-found', '-o', 'name'),
      ).trim()
    ) {
      pipe(
        'kubectl',
        kube(media, 'create', '-f', '-'),
        JSON.stringify({
          kind: 'Secret',
          apiVersion: 'v1',
          metadata: { name, namespace: media },
          data: encoded(server),
        }),
      );
    }
  }
  check(isDeepStrictEqual(get(media, 'secret', name).data, encoded(server)));
  if (mode === 'prepare') return;
  if (mode !== 'disable') {
    check(
      deployment.spec.replicas === 1 &&
        deployment.status.readyReplicas === 1 &&
        deployment.status.updatedReplicas === 1 &&
        deployment.status.observedGeneration === deployment.metadata.generation,
    );
    const pod = get('careflow', 'deployment', 'careflow-api').spec.template.spec;
    check(
      pod.volumes.some(
        (v) =>
          v.name === 'trust' &&
          v.projected?.sources.some(
            (s) =>
              s.secret?.name === 'careflow-api-synced' &&
              s.secret.items.some((i) => i.key === 'LIVEKIT_CERT' && i.path === 'livekit.pem'),
          ),
      ),
    );
  }
  const { ARN: SecretId } = await describe('api');
  const original = await read(SecretId);
  const current = JSON.parse(original.SecretString);
  const next = updateFields(current, api, mode === 'disable');
  if (mode === 'verify') {
    check(
      isDeepStrictEqual(current, next) &&
        isDeepStrictEqual(get('careflow', 'secret', 'careflow-api-synced').data, encoded(next)),
    );
    return;
  }
  if (isDeepStrictEqual(current, next)) return;
  // Stage first. Fail closed if another operator has moved AWSCURRENT.
  const stage = 'careflow-video-' + randomBytes(8).toString('hex');
  const { VersionId } = await send(
    new PutSecretValueCommand({
      SecretId,
      SecretString: JSON.stringify(next),
      VersionStages: [stage],
    }),
  );
  const move = (args) => send(new UpdateSecretVersionStageCommand({ SecretId, ...args }));
  try {
    await move({
      VersionStage: 'AWSCURRENT',
      RemoveFromVersionId: original.VersionId,
      MoveToVersionId: VersionId,
    });
  } finally {
    await move({ VersionStage: stage, RemoveFromVersionId: VersionId });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await operate(...process.argv.slice(2));
    console.log('Dev media credentials: ' + process.argv[2] + ' complete.');
  } catch (e) {
    console.error('Stopped at a Dev media prerequisite or operation.', e.name);
    process.exitCode = 1;
  }
}
