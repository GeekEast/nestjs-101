import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const region = 'ap-southeast-2';
const name = 'careflow-sandbox';
const budget = name + '-monthly';
const bucket = (account) => 'careflow-state-' + account + '-' + region;
const repo = 'GeekEast/nestjs-101';

// A failed query is never evidence of absence. Keep raw command errors private.
function attempt(fn) {
  try {
    return fn() ?? null;
  } catch {
    return null;
  }
}
export function target(env, aws) {
  const account = env.TF_VAR_account_id;
  if (!env.AWS_PROFILE?.trim() || !/^\d{12}$/.test(account ?? ''))
    throw Error('Set AWS_PROFILE and TF_VAR_account_id privately');
  if (Object.keys(env).some((k) => /^AWS_ENDPOINT_URL($|_)/i.test(k) && env[k]))
    throw Error('Remove endpoint overrides before inspecting AWS');
  const caller = attempt(() => aws('sts', 'get-caller-identity').Account);
  if (!caller) throw Error('Cannot verify AWS identity. Check the CLI and sign-in.');
  if (caller !== account)
    throw Error('Unexpected project identity. Stopping before discovery.');
  return account;
}

// Report counts only. Shared services are explicitly labeled as project-wide.
export function scan(account, aws) {
  const tagged = (operation, key) =>
    aws(
      'ec2',
      operation,
      operation === 'describe-nat-gateways' ? '--filter' : '--filters',
      'Name=tag:Project,Values=careflow',
      'Name=tag:Environment,Values=sandbox',
    )[key];
  const queries = {
    clusters: () => aws('eks', 'list-clusters').clusters.filter((x) => x === name),
    databases: () =>
      aws('rds', 'describe-db-instances').DBInstances.filter(
        (x) => x.DBInstanceIdentifier === name,
      ),
    repositories: () =>
      aws('ecr', 'describe-repositories').repositories.filter((x) => x.repositoryName === name),
    queues: () =>
      (aws('sqs', 'list-queues', '--queue-name-prefix', name + '-').QueueUrls ?? []).filter(
        (x) => [name + '-activity', name + '-failed'].includes(x.split('/').at(-1)),
      ),
    networks: () => tagged('describe-vpcs', 'Vpcs'),
    nodes: () =>
      aws(
        'ec2',
        'describe-instances',
        '--filters',
        'Name=tag:eks:eks-cluster-name,Values=' + name,
        'Name=instance-state-name,Values=pending,running,stopping,stopped',
      ).Reservations.flatMap((r) => r.Instances),
    disks: () =>
      aws(
        'ec2',
        'describe-volumes',
        '--filters',
        'Name=tag:eks:eks-cluster-name,Values=' + name,
      ).Volumes,
    gateways: () =>
      tagged('describe-nat-gateways', 'NatGateways').filter((g) => g.State !== 'deleted'),
    elasticIps: () => tagged('describe-addresses', 'Addresses'),
    roles: () =>
      aws('iam', 'list-roles').Roles.filter((x) => x.RoleName.startsWith(name + '-')),
    githubProviders: () =>
      aws('iam', 'list-open-id-connect-providers').OpenIDConnectProviderList.filter((x) =>
        x.Arn.endsWith('/token.actions.githubusercontent.com'),
      ),
    stateBuckets: () =>
      aws('s3api', 'list-buckets').Buckets.filter((x) => x.Name === bucket(account)),
    budgets: () =>
      (
        aws('budgets', 'describe-budgets', '--account-id', account, '--region', 'us-east-1')
          .Budgets ?? []
      ).filter((x) => x.BudgetName === budget),
  };
  for (const r of [region, 'us-east-1']) {
    queries['projectLogs ' + r] = () =>
      aws('logs', 'describe-log-groups', '--region', r).logGroups;
    queries['projectWaf ' + r] = () =>
      aws(
        'wafv2',
        'list-web-acls',
        '--scope',
        r === region ? 'REGIONAL' : 'CLOUDFRONT',
        '--region',
        r,
      ).WebACLs;
  }
  return Object.fromEntries(
    Object.entries(queries).map(([key, query]) => [key, attempt(() => query().length)]),
  );
}

export function localTools(run) {
  return {
    'Terraform >=1.11 and <2': () => {
      const [major, minor] = JSON.parse(run('terraform', 'version', '-json'))
        .terraform_version.split('.')
        .map(Number);
      return major === 1 && minor >= 11;
    },
    'Linux Docker': () => run('docker', 'info', '--format', '{{.OSType}}') === 'linux',
    Compose: () => !!run('docker', 'compose', 'version', '--short'),
    'Helm 3': () => run('helm', 'version', '--short').startsWith('v3.'),
    kind: () => !!run('kind', 'version'),
    kubectl: () =>
      !!JSON.parse(run('kubectl', 'version', '--client', '-o', 'json')).clientVersion,
    OpenSSL: () => !!run('openssl', 'version'),
    'AWS CLI v2': () => run('aws', '--version').startsWith('aws-cli/2.'),
    'GitHub CLI': () => !!run('gh', '--version'),
  };
}

export function doctor(account, aws, github, env, backend) {
  const args = ['--account-id', account, '--budget-name', budget, '--region', 'us-east-1'];
  const state = ['--bucket', bucket(account), '--expected-bucket-owner', account];
  const expected = {
    CAREFLOW_ACCOUNT_ID: account,
    CAREFLOW_REGION: region,
    CAREFLOW_ECR: account + '.dkr.ecr.' + region + '.amazonaws.com/' + name,
    CAREFLOW_PUBLISH_ROLE: 'arn:aws:iam::' + account + ':role/' + name + '-publisher',
  };
  const checks = {
    'Active AWS plan': () =>
      aws('freetier', 'get-account-plan-state', '--region', 'us-east-1').accountPlanStatus ===
      'ACTIVE',
    'Two standard availability zones': () =>
      aws(
        'ec2',
        'describe-availability-zones',
        '--filters',
        'Name=zone-type,Values=availability-zone',
        'Name=state,Values=available',
      ).AvailabilityZones.length >= 2,
    'EKS 1.36 standard support': () =>
      aws(
        'eks',
        'describe-cluster-versions',
        '--cluster-versions',
        '1.36',
      ).clusterVersions.some(
        (v) => v.clusterVersion === '1.36' && v.versionStatus === 'STANDARD_SUPPORT',
      ),
    'PostgreSQL 16 encrypted micro': () =>
      aws(
        'rds',
        'describe-orderable-db-instance-options',
        '--engine',
        'postgres',
        '--db-instance-class',
        'db.t4g.micro',
        '--vpc',
      ).OrderableDBInstanceOptions.some(
        (v) =>
          v.EngineVersion.startsWith('16.') &&
          v.SupportsStorageEncryption &&
          ['gp2', 'gp3'].includes(v.StorageType) &&
          v.MinStorageSize <= 20,
      ),
    'Monthly USD cost budget': () => {
      const b = aws('budgets', 'describe-budget', ...args).Budget;
      return (
        b.BudgetType === 'COST' &&
        b.TimeUnit === 'MONTHLY' &&
        b.BudgetLimit.Unit === 'USD' &&
        Number(b.BudgetLimit.Amount) > 0
      );
    },
    'Actual cost thresholds 50% and 90%': () => {
      const notes = aws('budgets', 'describe-notifications-for-budget', ...args).Notifications;
      return [50, 90].every((threshold) => {
        const matches = notes.filter(
          (n) =>
            n.Threshold === threshold &&
            n.NotificationType === 'ACTUAL' &&
            n.ComparisonOperator === 'GREATER_THAN',
        );
        if (matches.some((n) => n.ThresholdType === 'PERCENTAGE')) return true;
        if (!matches.some((n) => n.ThresholdType === undefined)) return false;
        // Budgets can omit ThresholdType. Look up the precise rule rather
        // than accepting an absolute dollar threshold with the same number.
        const rule = {
          NotificationType: 'ACTUAL',
          ComparisonOperator: 'GREATER_THAN',
          Threshold: threshold,
          ThresholdType: 'PERCENTAGE',
        };
        const types = aws(
          'budgets',
          'describe-subscribers-for-notification',
          ...args,
          '--notification',
          JSON.stringify(rule),
          '--query',
          'Subscribers[].SubscriptionType',
        );
        return types.includes('EMAIL');
      });
    },
    'State versioning': () =>
      aws('s3api', 'get-bucket-versioning', ...state).Status === 'Enabled',
    'State public access blocked': () => {
      const block = aws(
        's3api',
        'get-public-access-block',
        ...state,
      ).PublicAccessBlockConfiguration;
      return [
        'BlockPublicAcls',
        'IgnorePublicAcls',
        'BlockPublicPolicy',
        'RestrictPublicBuckets',
      ].every((k) => block[k] === true);
    },
    'State encryption': () =>
      aws(
        's3api',
        'get-bucket-encryption',
        ...state,
      ).ServerSideEncryptionConfiguration.Rules.some(
        (r) => r.ApplyServerSideEncryptionByDefault?.SSEAlgorithm === 'AES256',
      ),
    'Dev S3 backend metadata matches the project': () => backend,
    'Publish immutable ECR repository': () =>
      aws('ecr', 'describe-repositories', '--repository-names', name).repositories.some(
        (r) =>
          r.repositoryUri === expected.CAREFLOW_ECR &&
          r.imageTagMutability === 'IMMUTABLE' &&
          r.imageScanningConfiguration?.scanOnPush === true,
      ),
    'Publish role trusts only the reviewed subject': () => {
      const role = aws('iam', 'get-role', '--role-name', name + '-publisher').Role;
      const statements = role.AssumeRolePolicyDocument.Statement;
      const trust = statements[0];
      const claims = trust?.Condition?.StringEquals;
      return (
        role.Arn === expected.CAREFLOW_PUBLISH_ROLE &&
        statements.length === 1 &&
        trust.Effect === 'Allow' &&
        trust.Action === 'sts:AssumeRoleWithWebIdentity' &&
        Object.keys(trust.Principal).length === 1 &&
        trust.Principal.Federated ===
          'arn:aws:iam::' + account + ':oidc-provider/token.actions.githubusercontent.com' &&
        claims?.['token.actions.githubusercontent.com:aud'] === 'sts.amazonaws.com' &&
        !!env.TF_VAR_github_subject &&
        claims['token.actions.githubusercontent.com:sub'] === env.TF_VAR_github_subject
      );
    },
    'GitHub trusted main subject': () => {
      const oidc = github('oidc/customization/sub');
      return (
        oidc.use_default === true &&
        /^repo:GeekEast@\d+\/nestjs-101@\d+$/.test(oidc.sub_claim_prefix) &&
        oidc.use_immutable_subject === true &&
        env.TF_VAR_github_subject === oidc.sub_claim_prefix + ':ref:refs/heads/main'
      );
    },
  };
  for (const [label, service, code, min] of [
    ['Standard vCPUs', 'ec2', 'L-1216C47A', 4],
    ['Elastic IPs', 'ec2', 'L-0263D0A3', 1],
    ['VPCs', 'vpc', 'L-F678F1CE', 2],
    ['NAT per AZ', 'vpc', 'L-FE5A380F', 1],
    ['Clusters', 'eks', 'L-1194D53C', 1],
    ['DB instances', 'rds', 'L-7B6409FD', 1],
  ])
    checks['Quota ' + label + ' >= ' + min] = () =>
      aws(
        'service-quotas',
        'get-service-quota',
        '--service-code',
        service,
        '--quota-code',
        code,
      ).Quota.Value >= min;
  const variables = attempt(() => github('variables').flatMap((page) => page.variables));
  for (const [key, value] of Object.entries(expected))
    checks['Publish ' + key] = () =>
      variables?.some((v) => v.name === key && v.value === value);
  return checks;
}

function run(tool, ...args) {
  return execFileSync(tool, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30000,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    env: {
      ...process.env,
      CHECKPOINT_DISABLE: '1',
      AWS_CLI_AUTO_PROMPT: 'off',
      AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'true',
      GH_PROMPT_DISABLED: '1',
    },
  }).trim();
}
function report(checks) {
  for (const [label, check] of Object.entries(checks)) {
    const ok = attempt(check);
    console.log((ok === true ? '[PASS] ' : ok === false ? '[FAIL] ' : '[UNKNOWN] ') + label);
    if (ok !== true) process.exitCode = 1;
  }
}
export function readers(run, profile) {
  const aws = (service, operation, ...args) => {
    if (!/^(list|describe|get)-/.test(operation)) throw Error('Read operations only');
    const output = run(
      'aws',
      service,
      operation,
      ...args,
      ...(args.includes('--region') ? [] : ['--region', region]),
      '--profile',
      profile,
      '--output',
      'json',
      '--no-cli-pager',
    );
    // Both APIs can omit their optional list on a successful empty response.
    return output === '' && ['list-queues', 'describe-budgets'].includes(operation)
      ? {}
      : JSON.parse(output);
  };
  const github = (path) =>
    JSON.parse(
      run(
        'gh',
        'api',
        '--hostname',
        'github.com',
        'repos/' + repo + '/actions/' + path,
        ...(path === 'variables' ? ['--paginate', '--slurp'] : []),
      ),
    );
  return { aws, github };
}

export function devBackend(account, metadata) {
  const { type, config } = metadata.backend;
  return (
    type === 's3' &&
    config.region === region &&
    config.bucket === bucket(account) &&
    config.key === 'sandbox/terraform.tfstate' &&
    config.use_lockfile === true &&
    config.encrypt === true &&
    config.allowed_account_ids?.length === 1 &&
    config.allowed_account_ids[0] === account
  );
}

function main(mode) {
  if (!['inventory', 'doctor'].includes(mode) || process.argv.length !== 3)
    throw Error('Expected doctor or inventory without arguments');
  const env = process.env;
  const { aws, github } = readers(run, env.AWS_PROFILE);
  if (mode === 'doctor') report(localTools(run));
  const account = target(env, aws);
  console.log('[PASS] Expected project identity');
  if (mode === 'inventory') {
    const counts = scan(account, aws);
    for (const [label, count] of Object.entries(counts)) {
      console.log(label + ': ' + (count ?? 'UNKNOWN'));
      if (count === null) process.exitCode = 1;
    }
    return;
  }
  report({
    'Sydney profile and environment': () =>
      run('aws', 'configure', 'get', 'region', '--profile', env.AWS_PROFILE) === region &&
      [env.AWS_REGION, env.AWS_DEFAULT_REGION, env.TF_VAR_region].every(
        (v) => !v || v === region,
      ),
    ...doctor(
      account,
      aws,
      github,
      env,
      attempt(() =>
        devBackend(
          account,
          JSON.parse(
            readFileSync('infra/environments/dev/.terraform/terraform.tfstate', 'utf8'),
          ),
        ),
      ) ?? false,
    ),
  });
  console.log(
    process.exitCode
      ? 'Deployment readiness: BLOCKED'
      : 'Automated checks passed. Review the sandbox checklist before deployment.',
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv[2]);
  } catch (error) {
    console.error('[BLOCKED] ' + error.message);
    process.exitCode = 1;
  }
}
