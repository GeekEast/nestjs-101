import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import assert from 'node:assert/strict';
import { URL } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { provision } from './database.mjs';
import { parse, parseAllDocuments } from 'yaml';

const mode = process.argv[2] ?? 'helm';
if (
  ![
    'helm',
    'preview',
    'records',
    'all',
    'drills',
    'gitops',
    'release',
    'load',
    'observe',
  ].includes(mode)
)
  throw new Error('Unknown lab');
const built = process.argv[3] === '--built';
if (built && mode !== 'preview') throw Error('Only the preview can supply both images');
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
const get = (...args) =>
  execFileSync('kubectl', ['--context', 'kind-' + name, ...args], {
    env,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  }).trim();
const probe = (phase = 'check') =>
  kube(
    ['exec', '-i', 'deploy/careflow-api', '--', 'node', '--input-type=module', '-', phase],
    read('scripts/platform/probe.mjs'),
  );
const helm = (...args) => run('helm', [...args, '-f', 'infra/local/values.yaml']);
const read = (file) => readFileSync(file, 'utf8');
function secret(name, stringData) {
  kube(
    ['create', '-f', '-'],
    JSON.stringify({ apiVersion: 'v1', kind: 'Secret', metadata: { name }, stringData }),
  );
}

// Keep the emulator's per-run keys in memory. curl reads credentials on
// stdin, so neither kubectl arguments nor the command log contain secrets.
function provisionQueues(lab) {
  const dir = '/home/emulator/.aws/emulator/9297/';
  const file = (filename) =>
    execFileSync(
      'kubectl',
      ['--context', 'kind-' + name, 'exec', 'sqs', '--', 'cat', dir + filename],
      { env, encoding: 'utf8' },
    );
  const creds = file('emulator_credentials');
  const accessKeyId = creds.match(/aws_access_key_id\s*=\s*(\S+)/)?.[1];
  const secretAccessKey = creds.match(/aws_secret_access_key\s*=\s*(\S+)/)?.[1];
  if (!accessKeyId || !secretAccessKey) throw new Error('Missing AWS Emulator credentials');
  if (mode === 'release') {
    // Reuse this run's isolated emulator. No host AWS configuration or routable endpoint.
    const call = (operation, body) => {
      const response = execFileSync(
        'kubectl',
        [
          '--context',
          'kind-' + name,
          'exec',
          '-i',
          'sqs',
          '--',
          'curl',
          '-q',
          '-sS',
          '--max-time',
          '5',
          '--config',
          '-',
          '--cacert',
          dir + 'ca.pem',
          '--aws-sigv4',
          'aws:amz:ap-southeast-2:ssm',
          '-H',
          'Content-Type: application/x-amz-json-1.1',
          '-H',
          'X-Amz-Target: AmazonSSM.' + operation,
          '-d',
          JSON.stringify(body),
          '-w',
          '\\n%{http_code}',
          'https://127.0.0.1:9297/',
        ],
        {
          env,
          input: 'user = "' + accessKeyId + ':' + secretAccessKey + '"\n',
          encoding: 'utf8',
          timeout: 15000,
        },
      );
      const status = response.slice(-3);
      const data = JSON.parse(response.slice(0, -3));
      if (
        status === '400' &&
        operation === 'GetParameter' &&
        data.__type === 'ParameterNotFound'
      )
        return;
      if (status !== '200')
        throw Error('Local SSM ' + operation + ' failed with HTTP ' + status);
      return data;
    };
    lab.ssm = {
      get: (body) => call('GetParameter', body),
      put: (body) => call('PutParameter', body),
    };
  }
  const { region, queueURL } = parse(read('infra/local/values.yaml'));
  const queue = new URL(queueURL);
  const [, account, source] = queue.pathname.split('/');
  function create(QueueName, Attributes) {
    kube(
      [
        'exec',
        '-i',
        'sqs',
        '--',
        'curl',
        '-fsS',
        '--output',
        '/dev/null',
        '--config',
        '-',
        '--cacert',
        dir + 'ca.pem',
        '--aws-sigv4',
        'aws:amz:' + region + ':sqs',
        '-H',
        'Content-Type: application/x-amz-json-1.0',
        '-H',
        'X-Amz-Target: AmazonSQS.CreateQueue',
        '-d',
        JSON.stringify({ QueueName, Attributes }),
        'https://127.0.0.1:9297/',
      ],
      'user = "' + accessKeyId + ':' + secretAccessKey + '"\n',
    );
  }
  create('failed');
  create(source, {
    VisibilityTimeout: '3',
    RedrivePolicy: JSON.stringify({
      deadLetterTargetArn: 'arn:aws:sqs:' + region + ':' + account + ':failed',
      maxReceiveCount: '3',
    }),
  });
  return {
    AWS_ACCESS_KEY_ID: accessKeyId,
    AWS_SECRET_ACCESS_KEY: secretAccessKey,
    AWS_ENDPOINT_URL_SQS: queue.origin,
    CAREFLOW_EMULATOR_CA: file('ca.pem'),
  };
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
const gitops = parseAllDocuments(
  execFileSync(process.execPath, ['scripts/platform/release.mjs', '--gitops'], {
    input: JSON.stringify(sandbox),
    encoding: 'utf8',
  }),
).map((doc) => doc.toJS());
for (const overrides of [[], ['-f', 'infra/environments/prod/values.yaml']]) {
  run(
    'helm',
    ['lint', 'infra/chart', '-f', '-', ...overrides],
    JSON.stringify(application.spec.source.helm.valuesObject),
  );
}
try {
  run('docker', ['compose', '--profile', 'labs', 'build', 'sqs']);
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
    'kindest/node:v1.36.4@sha256:099e049362a1526b2db71494e1947aae99bd16290d7c895f2b7ea312e3cbfaed',
  ]);
  const lab = { work, name, env, kube, get, probe, application, gitops, run, read };
  if (mode === 'records') {
    await (await import('./preview-rollout.mjs')).rehearse(lab, sandbox);
  } else {
    await exercise(lab);
  }
} catch (error) {
  if (mode !== 'records') {
    try {
      kube(['logs', 'job/careflow-migrate', '--tail=6']);
    } catch {
      console.warn('No migration logs');
    }
  }
  kube(['get', 'pods', '-A', '-o', 'wide']);
  kube(['get', 'events', '-A', '--field-selector', 'type=Warning']);
  throw error;
} finally {
  run('kind', ['delete', 'cluster', '--name', name, '--kubeconfig', env.KUBECONFIG]);
  rmSync(work, { recursive: true, force: true });
}

async function exercise(lab) {
  const { postgres, sqs } = parse(read('compose.yaml')).services;
  // Validate the private routes without installing a controller or joining a tailnet.
  kube(['apply', '--dry-run=server', '-f', 'infra/tailscale/ingress/services.yaml']);
  run('kind', ['load', 'docker-image', sqs.image, '--name', name]);
  const password = randomUUID();
  const cert = join(work, 'server.crt'),
    key = join(work, 'server.key');
  const gitOpenSSL = join(
    process.env.ProgramFiles ?? 'C:/Program Files',
    'Git',
    'mingw64',
    'bin',
    'openssl.exe',
  );
  run(process.platform === 'win32' && existsSync(gitOpenSSL) ? gitOpenSSL : 'openssl', [
    'req',
    '-x509',
    '-nodes',
    '-newkey',
    'rsa:2048',
    '-days',
    '1',
    '-subj',
    '/CN=db',
    '-addext',
    'subjectAltName=DNS:db,DNS:db-proxy',
    '-keyout',
    key,
    '-out',
    cert,
  ]);
  secret('db-certificate', { 'server.crt': read(cert), 'server.key': read(key) });
  kube(['create', 'configmap', 'careflow-rds-ca', '--from-file=global-bundle.pem=' + cert]);
  secret('lab-database', { POSTGRES_PASSWORD: password });
  kube(
    ['apply', '-f', '-'],
    read('infra/local/dependencies.yaml')
      .replace('POSTGRES_IMAGE_FROM_COMPOSE', postgres.image)
      .replace('SQS_IMAGE_FROM_COMPOSE', sqs.image),
  );
  if (mode === 'helm' || mode === 'preview')
    run('kind', ['load', 'docker-image', 'careflow:preflight', '--name', name]);
  if (mode === 'helm' || mode === 'preview') {
    if (!built)
      run('docker', [
        'build',
        '-f',
        'apps/web/Dockerfile',
        '-t',
        'careflow-web:preflight',
        '.',
      ]);
    run('kind', ['load', 'docker-image', 'careflow-web:preflight', '--name', name]);
  }
  kube(['wait', '--for=condition=Ready', 'pod/db', 'pod/sqs', '--timeout=180s']);
  // An otherwise valid CA must not authorize an unrelated hostname.
  kube([
    'exec',
    'db',
    '--',
    'sh',
    '-ec',
    'export PGUSER=postgres PGDATABASE=postgres PGSSLROOTCERT=/cert/server.crt PGSSLMODE=verify-full PGPASSWORD="$POSTGRES_PASSWORD"; psql -h db -c "select 1"; if psql -h 127.0.0.1 -c "select 1" 2>/tmp/rejected; then exit 1; fi; grep -E "does not match|not match" /tmp/rejected',
  ]);
  const extended = !['helm', 'preview'].includes(mode);
  if (extended) await (await import('./drills.mjs')).proxy(lab);
  const queues = provisionQueues(lab);
  if (mode === 'all' || mode === 'drills') {
    // Drop the SQL stream after the setup pod starts. A clean psql exit
    // alone must never release credentials for roles that do not exist.
    const dropSql = (args, input) => kube(args, args[0] === 'exec' ? '\n' : input);
    assert.throws(() => provision(dropSql, 'db-proxy', 'postgres', password, queues), /psql/);
    assert.equal(
      get(
        'get',
        'secret/careflow-migrate',
        'secret/careflow-api',
        'secret/careflow-relay',
        'secret/careflow-worker',
        '--ignore-not-found',
        '-o',
        'name',
      ),
      '',
    );
    console.log('Empty SQL input blocked credential publication');
    // Force the third CREATE ROLE to fail. The first two must roll back.
    const sql = (q) => get('exec', 'db', '--', 'psql', '-U', 'postgres', '-Atc', q);
    sql('CREATE ROLE careflow_worker NOLOGIN');
    assert.throws(() => provision(kube, 'db-proxy', 'postgres', password, queues), /psql/);
    assert.equal(
      sql("SELECT count(*) FROM pg_roles WHERE rolname IN ('careflow_api','careflow_relay')"),
      '0',
    );
    assert.equal(
      get(
        'get',
        'secret/careflow-setup',
        'pod/careflow-setup',
        '--ignore-not-found',
        '-o',
        'name',
      ),
      '',
    );
    sql('DROP ROLE careflow_worker');
    console.log('Failed bootstrap rolled back and removed temporary credentials');
  }
  provision(kube, extended ? 'db-proxy' : 'db', 'postgres', password, queues);
  if (extended) {
    await (await import('./gitops.mjs')).rehearse(lab, mode);
  } else {
    helm('install', 'careflow', 'infra/chart', '--wait', '--timeout', '4m');
    probe();
    helm('upgrade', 'careflow', 'infra/chart', '--wait', '--timeout', '4m');
    kube(['rollout', 'restart', 'deploy/careflow-api']);
    kube(['rollout', 'status', 'deploy/careflow-api', '--timeout=120s']);
    probe();
    const apiGeneration = get(
      'get',
      'deploy/careflow-api',
      '-o',
      'jsonpath={.metadata.generation}',
    );
    for (const cdn of [true, false]) {
      run('helm', [
        cdn ? 'install' : 'upgrade',
        'web',
        'infra/web',
        '--set',
        'local=true',
        ...(cdn ? ['--set-string', 'cdnHost=dexample.cloudfront.net'] : []),
        '--wait',
        '--timeout',
        '3m',
      ]);
      kube(['rollout', 'status', 'deploy/careflow-web', '--timeout=120s']);
      kube(
        [
          'exec',
          '-i',
          'deploy/careflow-api',
          '--',
          'node',
          '--input-type=module',
          '-',
          cdn ? 'cdn' : 'local',
        ],
        read('scripts/platform/web-probe.mjs'),
      );
    }
    assert.equal(
      get('get', 'deploy/careflow-api', '-o', 'jsonpath={.metadata.generation}'),
      apiGeneration,
    );
    if (mode === 'preview') {
      const review = (op, revision) =>
        run('helm', [
          op,
          'review',
          'infra/preview',
          '--set-string',
          'number=18,revision=' + revision.repeat(40),
          '--set',
          'local=true',
          '--wait',
          '--timeout',
          '4m',
        ]);
      const sql = (query) =>
        get(
          'exec',
          'deploy/careflow-pr-18',
          '-c',
          'db',
          '--',
          'psql',
          '-U',
          'postgres',
          '-Atc',
          query,
        );
      review('install', 'a');
      const roster = () =>
        sql(
          'SELECT count(*) FROM (SELECT clinic, "doctorId" FROM slots WHERE "startsAt" > now() GROUP BY clinic, "doctorId" HAVING count(*) = 5) AS opening_sets',
        );
      assert.equal(roster(), '6', 'three clinicians per preview clinic');
      kube(
        [
          'exec',
          '-i',
          'deploy/careflow-pr-18',
          '-c',
          'api',
          '--',
          'node',
          '-r',
          '/preview/runtime.cjs',
          '--input-type=module',
          '-',
          'check',
        ],
        read('scripts/platform/probe.mjs').replace(
          'http://careflow-api:3100',
          'http://127.0.0.1:3100',
        ),
      );
      sql('CREATE TABLE preview_sentinel (id int)');
      assert.equal(sql("SELECT to_regclass('public.preview_sentinel')"), 'preview_sentinel');
      review('upgrade', 'b');
      assert.equal(roster(), '6', 'new preview revision restores both clinic schedules');
      assert.equal(sql("SELECT to_regclass('public.preview_sentinel')"), '');
      console.log('Preview revision received a fresh database');
      run('helm', ['uninstall', 'review', '--wait']);
      // Only local previews have a browser session. Never publish a runner port.
      const { preview } = await import('./preview.mjs');
      await preview(lab);
    }
  }
}
