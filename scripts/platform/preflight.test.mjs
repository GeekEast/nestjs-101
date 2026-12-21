import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { estimate } from './estimate.mjs';
import { parse } from 'yaml';
import { scan, doctor, target, localTools, readers, devBackend } from './preflight.mjs';

const account = '123456789012';
const env = { AWS_PROFILE: 'synthetic', TF_VAR_account_id: account };
const region = 'ap-southeast-2';
const name = 'careflow-sandbox';
const prefix = 'repo:GeekEast@10/nestjs-101@12';

test('CLI adapter pins identity, scopes WAF reads, and handles optional empty lists', () => {
  const calls = [];
  const { aws, github } = readers((tool, ...args) => {
    calls.push([tool, ...args]);
    if (tool === 'gh') return '[{"variables":[]}]';
    if (args[0] === 'wafv2') return '{"WebACLs":[]}';
    return '';
  }, env.AWS_PROFILE);
  assert.throws(() => aws('sqs', 'send-message'), /Read operations only/);
  assert.equal(calls.length, 0);
  const counts = scan(account, aws);
  assert.equal(counts.budgets, 0);
  assert.equal(counts.queues, 0);
  assert.equal(counts.clusters, null);
  const waf = calls.filter(([, s]) => s === 'wafv2');
  assert.deepEqual(
    waf.map((args) => [args[args.indexOf('--scope') + 1], args[args.indexOf('--region') + 1]]),
    [
      ['REGIONAL', region],
      ['CLOUDFRONT', 'us-east-1'],
    ],
  );
  for (const args of calls) {
    assert.equal(args[args.indexOf('--profile') + 1], env.AWS_PROFILE);
    assert.equal(args.filter((x) => x === '--region').length, 1);
  }
  assert.deepEqual(github('variables'), [{ variables: [] }]);
  assert.deepEqual(calls.at(-1).slice(-2), ['--paginate', '--slurp']);
});

test('no default identity, wrong project stops before inventory, errors stay private', () => {
  for (const bad of [{}, { ...env, AWS_PROFILE: '' }, { ...env, TF_VAR_account_id: '123' }]) {
    assert.throws(() => target(bad, () => assert.fail()), /AWS_PROFILE/);
  }
  let calls = 0;
  assert.throws(
    () => target({ ...env, AWS_ENDPOINT_URL_SQS: 'http://localhost' }, () => assert.fail()),
    /endpoint/,
  );
  assert.throws(
    () =>
      target(env, () => {
        calls++;
        return { Account: '000000000000' };
      }),
    /identity/,
  );
  assert.equal(calls, 1);
  assert.throws(
    () =>
      target(env, () => {
        throw Error('private');
      }),
    /^Error: Cannot verify/,
  );
});
test('a denied inventory read cannot masquerade as an empty sandbox', () => {
  const actions = [];
  const report = scan(account, (service, action) => {
    actions.push(action);
    if (service === 'sqs') return {};
    if (service === 'eks') return { clusters: [name, 'another'] };
    throw Error('private');
  });
  for (const action of actions) assert.match(action, /^(list|describe|get)-/);
  assert.equal(report.queues, 0);
  assert.equal(report.clusters, 1);
  assert.equal(report.databases, null);
  assert.doesNotMatch(JSON.stringify(report), /private|123456789012/);
});
test('estimate applies node charges per hour, NAT processing once and storage by duration', () => {
  assert.equal(estimate(2, 2, 1).total, 1.03);
  assert.equal(estimate(12, 2, 1).total, 5.85);
  assert.equal(estimate(2, 3, 1).total, 1.32);
  assert.equal(estimate(2, 2, 0).lines['NAT data'], 0);
  assert.equal(estimate(2, 2, 1).lines['NAT data'], estimate(12, 2, 1).lines['NAT data']);
  for (const n of [-1, 0, NaN, Infinity, 1.2]) assert.throws(() => estimate(n, 2, 1));
  assert.throws(() => estimate(2, 0, 1));
  assert.throws(() => estimate(2, 2, -1));
});
test('the doctor rejects a mixed project, missing thresholds and old cluster support', () => {
  const bad = doctor(
    account,
    (_, op) => {
      if (op === 'describe-cluster-versions')
        return {
          clusterVersions: [{ clusterVersion: '1.36', versionStatus: 'EXTENDED_SUPPORT' }],
        };
      if (op === 'describe-notifications-for-budget') return { Notifications: [] };
      throw Error('private');
    },
    (path) =>
      path === 'variables'
        ? [{ variables: [{ name: 'CAREFLOW_ACCOUNT_ID', value: '000000000000' }] }]
        : { use_default: true, use_immutable_subject: true, sub_claim_prefix: prefix },
    { TF_VAR_github_subject: prefix + ':ref:refs/heads/dev' },
    false,
  );
  for (const label of [
    'EKS 1.36 standard support',
    'Actual cost thresholds 50% and 90%',
    'Publish CAREFLOW_ACCOUNT_ID',
    'GitHub trusted main subject',
    'Dev S3 backend metadata matches the project',
  ])
    assert.equal(bad[label](), false);
});

test('a missing budget threshold type requires a confirmed percentage subscription', () => {
  const label = 'Actual cost thresholds 50% and 90%';
  const notes = [50, 90].map((Threshold) => ({
    NotificationType: 'ACTUAL',
    ComparisonOperator: 'GREATER_THAN',
    Threshold,
  }));
  const seen = [];
  let subscribers = ['EMAIL'];
  const aws = (service, operation, ...args) => {
    assert.equal(service, 'budgets');
    if (operation === 'describe-notifications-for-budget') return { Notifications: notes };
    assert.equal(operation, 'describe-subscribers-for-notification');
    assert.equal(args[args.indexOf('--query') + 1], 'Subscribers[].SubscriptionType');
    seen.push(JSON.parse(args[args.indexOf('--notification') + 1]));
    if (!subscribers) throw Error('Access denied');
    return subscribers;
  };
  const check = doctor(account, aws, () => [], {}, false)[label];
  assert.equal(check(), true);
  assert.deepEqual(
    seen,
    notes.map((n) => ({ ...n, ThresholdType: 'PERCENTAGE' })),
  );
  subscribers = ['SNS'];
  assert.equal(check(), false);
  subscribers = null;
  assert.throws(check, /Access denied/);
  notes[0].ThresholdType = 'ABSOLUTE_VALUE';
  assert.equal(check(), false);
});

test('the doctor rejects drift in the initialized Dev backend', () => {
  const expected = {
    bucket: 'careflow-state-' + account + '-' + region,
    region,
    key: 'sandbox/terraform.tfstate',
    encrypt: true,
    use_lockfile: true,
    allowed_account_ids: [account],
  };
  const matches = (changes) =>
    devBackend(account, { backend: { type: 's3', config: { ...expected, ...changes } } });
  assert.ok(matches({}));
  for (const change of [
    { key: 'prod/terraform.tfstate' },
    { bucket: 'other' },
    { use_lockfile: false },
    { encrypt: false },
    { allowed_account_ids: [account, '987654321012'] },
  ])
    assert.equal(matches(change), false);
});

test('environment roots share the platform, isolate state and vary only chart scale', () => {
  for (const [environment, key] of [
    ['dev', 'sandbox'],
    ['prod', 'prod'],
  ]) {
    const root = readFileSync('infra/environments/' + environment + '/main.tf', 'utf8');
    assert.match(root, /source\s+= "\.\.\/\.\.\/modules\/platform"/);
    assert.ok(root.includes('"' + key + '/terraform.tfstate"'));
    assert.match(root, /use_lockfile\s+= true/);
    assert.match(root, /encrypt\s+= true/);
  }
  assert.equal(
    readFileSync('infra/environments/dev/.terraform.lock.hcl', 'utf8'),
    readFileSync('infra/environments/prod/.terraform.lock.hcl', 'utf8'),
  );
  const base = parse(readFileSync('infra/chart/values.yaml', 'utf8'));
  assert.deepEqual([base.apiReplicas, base.relayReplicas, base.workerReplicas], [2, 1, 1]);
  assert.deepEqual(parse(readFileSync('infra/environments/prod/values.yaml', 'utf8')), {
    apiReplicas: 3,
    relayReplicas: 2,
    workerReplicas: 2,
  });
});

test('doctor validates the exact release, catches a Terraform target change and reads no secrets', () => {
  const tf = ['platform', 'database', 'eks']
    .map((moduleName) => readFileSync('infra/modules/' + moduleName + '/main.tf', 'utf8'))
    .join('\n');
  assert.match(tf, /version\s+= "1\.36"/);
  assert.match(tf, /instance_class\s+= "db\.t4g\.micro"/);
  assert.match(tf, /engine_version\s+= "16"/);
  const api = {
    'get-account-plan-state': { accountPlanStatus: 'ACTIVE' },
    'describe-availability-zones': { AvailabilityZones: [{}, {}] },
    'describe-cluster-versions': {
      clusterVersions: [{ clusterVersion: '1.36', versionStatus: 'STANDARD_SUPPORT' }],
    },
    'describe-orderable-db-instance-options': {
      OrderableDBInstanceOptions: [
        {
          EngineVersion: '16.15',
          SupportsStorageEncryption: true,
          StorageType: 'gp3',
          MinStorageSize: 20,
        },
      ],
    },
    'describe-budget': {
      Budget: {
        BudgetType: 'COST',
        TimeUnit: 'MONTHLY',
        BudgetLimit: { Unit: 'USD', Amount: '20' },
      },
    },
    'describe-notifications-for-budget': {
      Notifications: [50, 90].map((Threshold) => ({
        Threshold,
        ThresholdType: 'PERCENTAGE',
        NotificationType: 'ACTUAL',
        ComparisonOperator: 'GREATER_THAN',
      })),
    },
    'get-bucket-versioning': { Status: 'Enabled' },
    'get-public-access-block': {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        IgnorePublicAcls: true,
        BlockPublicPolicy: true,
        RestrictPublicBuckets: true,
      },
    },
    'get-bucket-encryption': {
      ServerSideEncryptionConfiguration: {
        Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }],
      },
    },
    'get-service-quota': { Quota: { Value: 5 } },
  };
  const vars = {
    CAREFLOW_ACCOUNT_ID: account,
    CAREFLOW_REGION: region,
    CAREFLOW_ECR: account + '.dkr.ecr.' + region + '.amazonaws.com/' + name,
    CAREFLOW_PUBLISH_ROLE: 'arn:aws:iam::' + account + ':role/' + name + '-publisher',
  };
  api['describe-repositories'] = {
    repositories: [
      {
        repositoryUri: vars.CAREFLOW_ECR,
        imageTagMutability: 'IMMUTABLE',
        imageScanningConfiguration: { scanOnPush: true },
      },
    ],
  };
  const trust = {
    Action: 'sts:AssumeRoleWithWebIdentity',
    Effect: 'Allow',
    Principal: {
      Federated:
        'arn:aws:iam::' + account + ':oidc-provider/token.actions.githubusercontent.com',
    },
    Condition: {
      StringEquals: {
        'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
        'token.actions.githubusercontent.com:sub': prefix + ':ref:refs/heads/main',
      },
    },
  };
  api['get-role'] = {
    Role: { Arn: vars.CAREFLOW_PUBLISH_ROLE, AssumeRolePolicyDocument: { Statement: [trust] } },
  };
  const checks = doctor(
    account,
    (service, op) => {
      assert.notEqual(service, 'secretsmanager');
      assert.ok(Object.hasOwn(api, op));
      return api[op];
    },
    (path) =>
      path === 'variables'
        ? [
            { variables: [] },
            { variables: Object.entries(vars).map(([name, value]) => ({ name, value })) },
          ]
        : { use_default: true, use_immutable_subject: true, sub_claim_prefix: prefix },
    { TF_VAR_github_subject: prefix + ':ref:refs/heads/main' },
    true,
  );
  for (const [label, check] of Object.entries(checks)) assert.equal(check(), true, label);
  trust.Condition.StringEquals['token.actions.githubusercontent.com:sub'] = 'repo:*';
  assert.equal(checks['Publish role trusts only the reviewed subject'](), false);
});
test('tool checks reject unsupported Terraform and Helm releases', () => {
  for (const [version, ok] of [
    ['1.10.9', false],
    ['1.11.0', true],
    ['1.14.6', true],
    ['2.0.0', false],
  ]) {
    const checks = localTools((tool) =>
      tool === 'terraform' ? JSON.stringify({ terraform_version: version }) : 'v4.0.0',
    );
    assert.equal(checks['Terraform >=1.11 and <2'](), ok);
    assert.equal(checks['Helm 3'](), false);
  }
});
