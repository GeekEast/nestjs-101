import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { parseAllDocuments, parse } from 'yaml';

const documents = (source) => parseAllDocuments(source).map((d) => d.toJS());
const render = (name, ...extra) =>
  documents(
    execFileSync('helm', ['template', 'lab', 'infra/' + name, ...extra], {
      encoding: 'utf8',
      stdio: 'pipe',
    }),
  );
const hasHelm = spawnSync('helm', ['version', '--short']).status === 0;
const project = '123456789012';
const config = {
  region: 'ap-southeast-2',
  repository: project + '.dkr.ecr.ap-southeast-2.amazonaws.com/careflow-sandbox',
  queue: 'https://sqs.ap-southeast-2.amazonaws.com/' + project + '/careflow-sandbox-activity',
};
const read = (f) => readFileSync(f, 'utf8');
test('the platform is separate from API promotion, has no RBAC or raw Secret authority and cannot prune', () => {
  const [policy, app] = documents(read('infra/environments/dev/workflows.yaml'));
  assert.deepEqual(policy.spec.destinations, [app.spec.destination]);
  assert.equal(app.spec.destination.namespace, 'careflow');
  assert.equal(app.spec.project, policy.metadata.name);
  assert.deepEqual(policy.spec.clusterResourceWhitelist, []);
  assert.deepEqual(policy.spec.namespaceResourceWhitelist.map((r) => r.kind).sort(), [
    'Certificate',
    'ConfigMap',
    'Deployment',
    'ExternalSecret',
    'Ingress',
    'Issuer',
    'NetworkPolicy',
    'Service',
  ]);
  assert.equal(app.spec.syncPolicy.automated.prune, false);
  assert.equal(app.spec.source.path, 'infra/workflows');
  assert.equal(parse(read('infra/chart/values.yaml')).devWorkflows, false);
  const values = (flag) =>
    documents(
      execFileSync(process.execPath, ['scripts/platform/release.mjs', '--gitops', flag], {
        input: JSON.stringify(config),
        encoding: 'utf8',
      }),
    )[1].spec.template.spec.source.helm.valuesObject;
  assert.deepEqual(values('--workflows'), { ...values('--operations'), devWorkflows: true });
  assert.equal(values('--operations').devWorkflows, undefined);
  for (const mode of ['project', 'enforce']) {
    assert.deepEqual(values('--' + mode + '-authorization'), {
      ...values('--workflows'),
      devAuthorization: mode,
    });
  }
  assert.throws(() => values('constructor'));
});
test(
  'only private Dev API replicas can use the workflow client identity',
  { skip: !hasHelm },
  () => {
    const args = [
      '--set-string',
      'image=example.invalid/api@sha256:' + 'a'.repeat(64),
      '--set-string',
      'queueURL=' + config.queue,
    ];
    const workloads = render(
      'chart',
      ...args,
      '--set',
      'devWorkflows=true,syncedSecrets=true,devTelemetry=true',
    ).filter((d) => ['Deployment', 'Job'].includes(d.kind));
    assert.equal(workloads.length, 4);
    for (const item of workloads) {
      const pod = item.spec.template.spec;
      const role = pod.containers[0];
      assert.equal(
        role.env?.find((e) => e.name === 'CAREFLOW_NOTIFICATIONS')?.value,
        role.name === 'api' ? 'dev' : undefined,
      );
      assert.equal(
        pod.volumes.some((v) => v.secret?.secretName === 'careflow-temporal-client'),
        role.name === 'api',
      );
    }
    assert.throws(() => render('chart', ...args, '--set', 'devWorkflows=true'));
    assert.throws(() =>
      render(
        'chart',
        ...args,
        '--set',
        'local=true,syncedSecrets=true,devTelemetry=true,devWorkflows=true',
      ),
    );
  },
);
test(
  'only Temporal reads the rendered database config and only schema needs SQL environment keys',
  { skip: !hasHelm },
  () => {
    const docs = render('workflows');
    const resource = (kind) => docs.find((d) => d.kind === kind);
    const target = resource('ExternalSecret').spec.target;
    assert.deepEqual(Object.keys(resource('ConfigMap').data), ['nginx.conf']);
    assert.equal(target.template.mergePolicy, 'Merge');
    assert.match(
      target.template.data['development.yaml'],
      /password: {{ \.SQL_PASSWORD \| toJson }}/,
    );
    const pod = resource('Deployment').spec.template.spec;
    const db = pod.volumes.find((v) => v.secret?.secretName === target.name);
    assert.deepEqual(db.secret.items, [{ key: 'development.yaml', path: 'development.yaml' }]);
    for (const c of [...pod.initContainers, ...pod.containers]) {
      const mounts = (c.volumeMounts ?? []).filter((v) => v.name === db.name);
      assert.deepEqual(
        mounts,
        c.name === 'temporal'
          ? [{ name: db.name, mountPath: '/etc/temporal/config', readOnly: true }]
          : [],
      );
      const keys = (c.env ?? [])
        .map((e) => e.valueFrom?.secretKeyRef)
        .filter((k) => k?.name === target.name);
      assert.deepEqual(
        keys.map((k) => k.key),
        c.name === 'schema' ? ['SQL_HOST', 'SQL_PASSWORD'] : [],
      );
    }
  },
);
test(
  'workflow traffic stays internal and only the two named tailnet proxies can inspect it',
  { skip: !hasHelm },
  () => {
    const docs = render('workflows');
    const select = (kind) => docs.filter((d) => d.kind === kind);
    const pod = select('Deployment')[0].spec.template.spec;
    assert.equal(pod.automountServiceAccountToken, false);
    assert.equal(pod.securityContext.runAsNonRoot, true);
    assert.equal(pod.hostNetwork, undefined);
    for (const c of [...pod.initContainers, ...pod.containers]) {
      assert.match(c.image, /@sha256:[a-f0-9]{64}$/);
      assert.equal(c.securityContext.readOnlyRootFilesystem, true);
      assert.equal(c.securityContext.allowPrivilegeEscalation, false);
      assert.deepEqual(c.securityContext.capabilities.drop, ['ALL']);
    }
    assert.deepEqual(
      select('Service')
        .flatMap((d) => d.spec.ports.map((p) => p.port))
        .sort(),
      [7443, 8080, 8081, 8443],
    );
    const ingress = select('Ingress');
    assert.equal(ingress.length, 2);
    const rules = select('NetworkPolicy')[0].spec.ingress;
    assert.equal(rules.length, 4);
    assert.deepEqual(rules[1], {
      from: [{ podSelector: { matchLabels: { app: 'careflow-files' } } }],
      ports: [{ port: 7443, protocol: 'TCP' }],
    });
    const files = select('ExternalSecret').find(
      (x) => x.metadata.name === 'careflow-files-credentials',
    );
    assert.deepEqual(files.spec.data, [
      {
        secretKey: 'DATABASE_URL',
        remoteRef: { key: '/careflow/dev/temporal', property: 'FILES_DATABASE_URL' },
      },
    ]);
    assert(!files.spec.dataFrom);
    assert.deepEqual(rules[0].from, [
      { podSelector: { matchLabels: { app: 'careflow-api' } } },
    ]);
    assert.deepEqual(
      rules[0].ports.map((p) => p.port),
      [7443, 8443],
    );
    for (const route of ingress) {
      assert.equal(route.spec.ingressClassName, 'tailscale');
      assert.equal(route.metadata.annotations, undefined);
      const r = rules.find(
        (rule) => rule.ports[0].port === route.spec.defaultBackend.service.port.number,
      );
      assert.equal(r.from.length, 1);
      assert.equal(
        r.from[0].namespaceSelector.matchLabels['kubernetes.io/metadata.name'],
        'tailscale',
      );
      assert.equal(
        r.from[0].podSelector.matchLabels['tailscale.com/parent-resource'],
        route.metadata.name,
      );
    }
    assert.equal(
      pod.containers
        .find((c) => c.name === 'ui')
        .env.find((e) => e.name === 'TEMPORAL_DISABLE_WRITE_ACTIONS').value,
      'true',
    );
    assert.deepEqual(
      select('ExternalSecret')[0].spec.data.map((d) => d.remoteRef.property),
      ['SQL_HOST', 'SQL_PASSWORD'],
    );
  },
);

test(
  'authorization is private, additive and scoped to its own project',
  { skip: !hasHelm },
  () => {
    const [policy, app] = documents(read('infra/environments/dev/authorization.yaml'));
    assert.deepEqual(policy.spec.destinations, [app.spec.destination]);
    assert.equal(app.spec.destination.namespace, 'careflow');
    assert.equal(app.spec.project, policy.metadata.name);
    assert.equal(app.spec.source.path, 'infra/authorization');
    assert.deepEqual(policy.spec.clusterResourceWhitelist, []);
    assert.equal(app.spec.syncPolicy.automated.prune, false);
    const allowed = [
      'Certificate',
      'Issuer',
      'ExternalSecret',
      'Deployment',
      'ConfigMap',
      'NetworkPolicy',
      'Service',
    ];
    assert.deepEqual(
      policy.spec.namespaceResourceWhitelist.map((r) => r.kind).sort(),
      allowed.sort(),
    );
    const docs = render('authorization');
    assert.ok(docs.every((d) => allowed.includes(d.kind)));
    const services = docs.filter((d) => d.kind === 'Service');
    assert.equal(services.length, 1);
    assert.equal(services[0].spec.type ?? 'ClusterIP', 'ClusterIP');
    assert.deepEqual(
      services[0].spec.ports.map((p) => p.port),
      [8443],
    );
    const fields = Object.fromEntries(
      docs
        .filter((d) => d.kind === 'ExternalSecret')
        .map((d) => [d.metadata.name, d.spec.data.map((k) => k.remoteRef.property).sort()]),
    );
    assert.deepEqual(fields, {
      'careflow-graph-credentials': [
        'SPICEDB_DATASTORE_CONN_URI',
        'SPICEDB_GRPC_PRESHARED_KEY',
      ],
      'careflow-proxy-credentials': ['SPICEDB_GRPC_PRESHARED_KEY'],
      'careflow-projection-credentials': ['DATABASE_URL'],
    });
  },
);

test(
  'projection starts before enforcement, only the projector may write relationships',
  { skip: !hasHelm },
  () => {
    const chart = (mode, workflows = true) =>
      render(
        'chart',
        '--set-string',
        'image=example.invalid/api@sha256:' + 'a'.repeat(64),
        '--set-string',
        'queueURL=' + config.queue,
        '--set',
        'devWorkflows=' +
          workflows +
          ',syncedSecrets=true,devTelemetry=true,devAuthorization=' +
          mode,
      );
    assert.throws(() => chart('enforce', false));
    assert.throws(() => chart('wrong'));
    for (const mode of ['disabled', 'project', 'enforce']) {
      const pods = chart(mode)
        .filter((d) => ['Deployment', 'Job'].includes(d.kind))
        .map((d) => d.spec.template.spec);
      assert.equal(pods.length, mode === 'disabled' ? 4 : mode === 'enforce' ? 6 : 5);
      for (const pod of pods) {
        const c = pod.containers[0];
        const cert = pod.volumes.find((v) => v.name === 'graph')?.secret.secretName;
        const reader = c.name === 'api' && mode === 'enforce';
        assert.equal(
          cert,
          c.name === 'projection'
            ? 'careflow-graph-writer'
            : reader
              ? 'careflow-graph-reader'
              : undefined,
        );
        const flag = (name) => c.env?.find((e) => e.name === name)?.value;
        assert.equal(flag('CAREFLOW_AUTHORIZATION'), reader ? 'enforce' : undefined);
        assert.equal(
          flag('CAREFLOW_PROJECT_PERMISSIONS'),
          mode !== 'disabled' && ['migrate', 'projection'].includes(c.name) ? 'dev' : undefined,
        );
        assert.equal(
          JSON.stringify(pod).includes('careflow-projection-credentials'),
          c.name === 'projection',
        );
        assert.ok(!JSON.stringify(pod).includes('careflow-graph-credentials'));
      }
    }
  },
);

test(
  'only one separate Dev worker gets the scanner and its dedicated identity',
  { skip: !hasHelm },
  () => {
    const pods = (mode, enabled) =>
      render(
        'chart',
        '--set-string',
        'image=example.invalid/api@sha256:' + 'a'.repeat(64),
        '--set-string',
        'queueURL=' + config.queue,
        '--set',
        'syncedSecrets=true,devTelemetry=true,devWorkflows=true,devAuthorization=' +
          mode +
          (enabled ? '' : ',devVisitFiles=false'),
      ).filter((d) => ['Deployment', 'Job'].includes(d.kind));
    for (const [mode, on] of [
      ['enforce', true],
      ['enforce', false],
      ['project', true],
      ['disabled', true],
    ]) {
      const rendered = pods(mode, on);
      const api = rendered.find((d) => d.metadata.name === 'careflow-api');
      assert.equal(
        api.metadata.annotations?.['careflow.io/file-worker'],
        mode === 'enforce' && on ? 'required' : undefined,
      );
      const workers = rendered.filter((d) => d.metadata.name === 'careflow-files');
      assert.equal(workers.length, Number(mode === 'enforce' && on));
      if (workers.length) {
        assert.equal(workers[0].spec.replicas, 1);
        assert.equal(workers[0].spec.strategy.type, 'Recreate');
      }
      for (const workload of rendered) {
        const pod = workload.spec.template.spec;
        const c = pod.containers[0];
        const enabled = mode === 'enforce' && on && c.name === 'files';
        assert.equal(
          c.env?.find((e) => e.name === 'CAREFLOW_FILES')?.value,
          mode === 'enforce' && on && c.name === 'api' ? 'dev' : undefined,
        );
        const scanner = pod.initContainers?.find((i) => i.name === 'clamav');
        assert.equal(!!scanner, enabled);
        assert.equal(
          pod.volumes.some((v) => v.name === 'clamav-work'),
          enabled,
        );
        assert.equal(JSON.stringify(pod).includes('careflow-files-credentials'), enabled);
        if (!enabled) continue;
        assert(!c.envFrom && !c.ports);
        assert.deepEqual(c.args, ['dist/src/clinical-files/run.js']);
        assert.deepEqual(c.env, [
          {
            name: 'DATABASE_URL',
            valueFrom: {
              secretKeyRef: { name: 'careflow-files-credentials', key: 'DATABASE_URL' },
            },
          },
        ]);
        assert.deepEqual(
          c.volumeMounts.map((v) => v.name),
          ['workflows', 'trust'],
        );
        assert(!JSON.stringify(pod).includes('careflow-api-synced'));
        assert.equal(pod.automountServiceAccountToken, false);
        assert.equal(scanner.restartPolicy, 'Always');
        assert.equal(scanner.image, parse(read('compose.yaml')).services.clamav.image);
        assert.deepEqual(scanner.volumeMounts, [{ name: 'clamav-work', mountPath: '/tmp' }]);
        assert(!scanner.env && !scanner.envFrom && !scanner.ports);
        assert(!c.volumeMounts.some((v) => v.name === 'clamav-work'));
        assert(
          scanner.securityContext.runAsNonRoot &&
            scanner.securityContext.readOnlyRootFilesystem,
        );
        assert.deepEqual(scanner.securityContext.capabilities.drop, ['ALL']);
        assert.match(scanner.args[0], /^TCPAddr 127\.0\.0\.1$/m);
        assert.match(scanner.args[0], /^FailIfCvdOlderThan 7$/m);
        assert.match(scanner.args[0], /^freshclam --daemon/m);
        assert.equal(scanner.resources.limits.memory, '2560Mi');
        assert.deepEqual(scanner.livenessProbe.exec, scanner.startupProbe.exec);
      }
    }
  },
);
