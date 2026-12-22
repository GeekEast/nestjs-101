import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import {
  SecretsManagerClient,
  DescribeSecretCommand,
  GetSecretValueCommand,
  PutSecretValueCommand,
} from '@aws-sdk/client-secrets-manager';

const roles = ['api', 'relay', 'worker', 'migrate', 'grafana'];
const region = 'ap-southeast-2';
function check(condition) {
  if (!condition) throw new Error('Credential precondition failed');
}

export function validate(role, fields) {
  const keys = role === 'grafana' ? ['password'] : ['DATABASE_URL'];
  if (role === 'api')
    keys.push(
      'JWT_SECRET',
      'DOCTOR_PASSWORD',
      'ADMIN_PASSWORD',
      'SECOND_PASSWORD',
      'DESK_PASSWORD',
    );
  if (role === 'migrate') {
    keys.push('CLOUD_GRANTS');
    check(fields.CLOUD_GRANTS === 'true');
  }
  check(roles.includes(role) && isDeepStrictEqual(Object.keys(fields).sort(), keys.sort()));
  for (const key of keys) check(typeof fields[key] === 'string' && fields[key].length > 0);
  if (role === 'grafana') return;
  const db = new globalThis.URL(fields.DATABASE_URL);
  check(
    db.protocol === 'postgres:' &&
      db.username === 'careflow_' + role &&
      db.password &&
      db.hostname.endsWith('.ap-southeast-2.rds.amazonaws.com') &&
      db.pathname === '/careflow' &&
      db.searchParams.get('sslmode') === 'verify-full' &&
      db.searchParams.get('sslrootcert') === '/trust/global-bundle.pem',
  );
}

// Only seed empty containers. A partial retry must never replace an existing version.
export async function reconcile(mode, project, read, send) {
  check(['seed', 'verify'].includes(mode) && /^\d{12}$/.test(project));
  const writes = [];
  for (const role of roles) {
    const name = '/careflow/dev/' + role;
    const metadata = await send(new DescribeSecretCommand({ SecretId: name }));
    const id = metadata.ARN;
    check(
      metadata.Name === name &&
        !metadata.DeletedDate &&
        id.startsWith(
          'arn:aws:secretsmanager:' + region + ':' + project + ':secret:' + name + '-',
        ),
    );
    const stages = Object.values(metadata.VersionIdsToStages ?? {});
    const local = role === 'grafana' ? undefined : read('careflow-' + role);
    if (local) validate(role, local);
    if (!stages.length) {
      check(mode === 'seed' && (local || role === 'grafana'));
      writes.push({ id, value: local ?? { password: randomBytes(32).toString('hex') } });
      continue;
    }
    check(stages.some((versions) => versions.includes('AWSCURRENT')));
    const result = await send(
      new GetSecretValueCommand({ SecretId: id, VersionStage: 'AWSCURRENT' }),
    );
    const current = JSON.parse(result.SecretString);
    validate(role, current);
    if (local) check(isDeepStrictEqual(current, local));
    if (mode === 'verify')
      check(isDeepStrictEqual(current, read('careflow-' + role + '-synced')));
  }
  for (const { id, value } of writes) {
    await send(
      new PutSecretValueCommand({ SecretId: id, SecretString: JSON.stringify(value) }),
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, context] = process.argv.slice(2);
  try {
    const project = context.match(
      /^arn:aws:eks:ap-southeast-2:(\d{12}):cluster\/careflow-sandbox$/,
    )?.[1];
    check(project && process.env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS === 'true');
    const read = (name) => {
      const result = spawnSync(
        'kubectl',
        ['--context', context, '-n', 'careflow', 'get', 'secret', name, '-o', 'json'],
        { encoding: 'utf8' },
      );
      check(result.status === 0);
      return Object.fromEntries(
        Object.entries(JSON.parse(result.stdout).data).map(([k, v]) => [
          k,
          Buffer.from(v, 'base64').toString('utf8'),
        ]),
      );
    };
    const client = new SecretsManagerClient({ region });
    await reconcile(mode, project, read, (command) => client.send(command));
    console.log('Checked five Dev secret containers. Completed ' + mode + '.');
  } catch {
    console.error(
      'Stopped. Verify Dev identity, source fields, versions and sync status privately.',
    );
    process.exitCode = 1;
  }
}
