import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, parseAllDocuments } from 'yaml';
import { reconcile, validate } from './runtime-secrets.mjs';

const read = (path) => readFileSync(path, 'utf8');
const project = '123456789012';
function example() {
  const data = new Map();
  const read = (name) => {
    const role = name.split('-')[1];
    if (name.endsWith('-synced')) return data.get(role);
    const vars = {
      DATABASE_URL:
        'postgres://careflow_' +
        role +
        ':example@training.ap-southeast-2.rds.amazonaws.com:5432/careflow?sslmode=verify-full&sslrootcert=/trust/global-bundle.pem',
    };
    if (role === 'api')
      for (const k of [
        'JWT_SECRET',
        'DOCTOR_PASSWORD',
        'ADMIN_PASSWORD',
        'SECOND_PASSWORD',
        'DESK_PASSWORD',
      ])
        vars[k] = 'example';
    if (role === 'migrate') vars.CLOUD_GRANTS = 'true';
    return vars;
  };
  const send = ({ input }) => {
    const role = input.SecretId.split('/').at(-1).split('-')[0];
    if (input.SecretString) {
      assert.ok(!data.has(role));
      data.set(role, JSON.parse(input.SecretString));
    } else if (input.VersionStage) return { SecretString: JSON.stringify(data.get(role)) };
    else
      return {
        Name: input.SecretId,
        ARN:
          'arn:aws:secretsmanager:ap-southeast-2:' +
          project +
          ':secret:' +
          input.SecretId +
          '-abc123',
        VersionIdsToStages: data.has(role) ? { live: ['AWSCURRENT'] } : {},
      };
  };
  return { data, read, send };
}

test('resume a partial seed without replacing versions and detect a stale target', async () => {
  const { data, read, send } = example();
  await assert.rejects(reconcile('verify', project, read, send));
  assert.equal(data.size, 0);
  data.set('relay', read('careflow-relay'));
  await reconcile('seed', project, read, send);
  assert.equal(data.size, 5);
  await reconcile('seed', project, read, send);
  await reconcile('verify', project, read, send);
  await assert.rejects(
    reconcile('verify', project, (n) => (n.endsWith('worker-synced') ? {} : read(n)), send),
  );
});

test('reject drift before any write, mismatched project, emulator keys and role swaps', async () => {
  const { data, read, send } = example();
  data.set('worker', {
    ...read('careflow-worker'),
    DATABASE_URL: read('careflow-worker').DATABASE_URL.replace('example', 'other'),
  });
  await assert.rejects(reconcile('seed', project, read, send));
  assert.equal(data.size, 1);
  await assert.rejects(reconcile('seed', '000000000000', read, send));
  assert.throws(() =>
    validate('worker', { ...read('careflow-worker'), AWS_ACCESS_KEY_ID: 'unexpected' }),
  );
  assert.throws(() => validate('api', read('careflow-migrate')));
});

test('a PR that can affect the preview gets a disposable one without AWS, write access or persisted checkout credentials', () => {
  const workflow = parse(read('.github/workflows/cloud.yml'));
  assert.deepEqual(workflow.on.pull_request.types, [
    'opened',
    'synchronize',
    'reopened',
    'labeled',
  ]);
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.doesNotMatch(
    JSON.stringify(workflow),
    /pull_request_target|secrets\.|id-token|self-hosted/,
  );
  const job = workflow.jobs.cluster;
  // A skipped job can still give the downstream publisher a successful workflow.
  assert.equal(job.if, undefined);
  assert.equal(job.steps[0].with['persist-credentials'], false);
  // scripts/platform/selection.test.mjs covers when this step may be skipped.
  assert.ok(
    job.steps.some((s) => s.run?.includes('node scripts/platform/kind.mjs preview --built')),
  );
  assert.ok(
    job.steps.some((s) => s.run?.includes('GITHUB_STEP_SUMMARY') && s.if?.includes('always()')),
  );
});

test('private operations app cannot manage RBAC or raw secrets and has a scoped controller', () => {
  const [project, app] = parseAllDocuments(read('infra/environments/dev/operations.yaml')).map(
    (d) => d.toJS(),
  );
  assert.deepEqual(project.spec.destinations, [app.spec.destination]);
  assert.equal(app.spec.project, project.metadata.name);
  assert.equal(app.spec.destination.namespace, 'careflow');
  assert.deepEqual(
    project.spec.namespaceResourceWhitelist.map((r) => r.kind),
    ['SecretStore', 'ExternalSecret', 'ConfigMap', 'Service', 'Deployment'],
  );
  const controller = parse(read('infra/operations/controller.yaml'));
  assert.equal(controller.scopedNamespace, 'careflow');
  assert.ok(
    controller.scopedRBAC && !controller.processClusterStore && !controller.processPushSecret,
  );
  assert.match(controller.image.tag, /@sha256:[a-f0-9]{64}$/);
});
