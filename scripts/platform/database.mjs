import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const key = () => randomBytes(32).toString('hex');
const create = (kube, kind, name, fields) =>
  kube(
    ['create', '-f', '-'],
    JSON.stringify({ apiVersion: 'v1', kind, metadata: { name }, ...fields }),
  );

// One-time bootstrap for a fresh, disposable database. SQL and generated
// passwords travel on stdin. Never pass them as process arguments or echo them.
export function provision(kube, host, owner, password, local = false) {
  const db = local ? 'postgres' : 'careflow';
  const secret = (name, stringData) =>
    create(kube, 'Secret', 'careflow-' + name, { stringData });
  const passwords = Object.fromEntries(
    ['api', 'relay', 'worker', 'migrate'].map((role) => [role, key()]),
  );
  const image = parse(readFileSync('compose.yaml', 'utf8')).services.postgres.image;
  const ca = '/trust/global-bundle.pem';
  secret('setup', {
    PGUSER: owner,
    PGPASSWORD: password,
    PGHOST: host,
    PGDATABASE: db,
    ...(local ? {} : { PGSSLMODE: 'verify-full', PGSSLROOTCERT: ca }),
  });
  try {
    create(kube, 'Pod', 'careflow-setup', {
      spec: {
        automountServiceAccountToken: false,
        restartPolicy: 'Never',
        activeDeadlineSeconds: 240,
        volumes: local ? [] : [{ name: 'trust', configMap: { name: 'careflow-rds-ca' } }],
        containers: [
          {
            image,
            name: 'psql',
            command: ['sleep', '240'],
            securityContext: { runAsUser: 1000, allowPrivilegeEscalation: false },
            volumeMounts: local ? [] : [{ name: 'trust', mountPath: '/trust', readOnly: true }],
            envFrom: [{ secretRef: { name: 'careflow-setup' } }],
          },
        ],
      },
    });
    kube(['wait', '--for=condition=Ready', 'pod/careflow-setup', '--timeout=180s']);
    const sql = [
      'BEGIN;',
      ...Object.entries(passwords).map(
        ([role, pw]) => 'CREATE ROLE careflow_' + role + " LOGIN PASSWORD '" + pw + "';",
      ),
      'GRANT CREATE ON SCHEMA public TO careflow_migrate;',
      'COMMIT;',
    ].join('\n');
    // psql -q, with client diagnostics suppressed to keep failed DDL out of logs.
    kube(
      [
        'exec',
        '-i',
        'careflow-setup',
        '--',
        'sh',
        '-c',
        'psql -X -q -v ON_ERROR_STOP=1 2>/dev/null',
      ],
      sql,
    );
    for (const [role, pw] of Object.entries(passwords)) {
      const url =
        'postgres://careflow_' +
        role +
        ':' +
        pw +
        '@' +
        host +
        ':5432/' +
        db +
        (local ? '' : '?sslmode=verify-full&sslrootcert=' + ca);
      const vars = { DATABASE_URL: url };
      if (role === 'migrate') vars.CLOUD_GRANTS = 'true';
      else if (role === 'api')
        for (const name of [
          'JWT_SECRET',
          'DOCTOR_PASSWORD',
          'ADMIN_PASSWORD',
          'SECOND_PASSWORD',
          'DESK_PASSWORD',
        ])
          vars[name] = key();
      else if (local)
        Object.assign(vars, {
          AWS_ACCESS_KEY_ID: 'synthetic',
          AWS_SECRET_ACCESS_KEY: 'synthetic',
          AWS_ENDPOINT_URL_SQS: 'http://sqs:9324',
        });
      secret(role, vars);
    }
  } finally {
    try {
      kube(['delete', 'pod/careflow-setup', '--ignore-not-found']);
    } finally {
      kube(['delete', 'secret/careflow-setup']);
    }
  }
}
