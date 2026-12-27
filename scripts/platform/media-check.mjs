import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { parse, parseAllDocuments } from 'yaml';
import { bootstrap } from './media.mjs';
import { generate, projectMedia, updateFields } from './media-credentials.mjs';
import { run, sandboxContext, selectedContext } from './developer.mjs';

const platform = {
  role: 'careflow-sandbox-media',
  securityGroup: 'sg-00000000000000002',
  subnets: ['subnet-00000000000000001', 'subnet-00000000000000002'],
};
const ephemeral = generate();
const { server, api } = projectMedia(ephemeral, 'careflow-dev-rtc.example.ts.net');
assert.deepEqual(Object.keys(server).sort(), ['keys', 'tls.crt', 'tls.key']);
assert(!JSON.stringify(api).includes('PRIVATE KEY'));
assert.equal(api.LIVEKIT_CERT, server['tls.crt']);
assert.equal(api.LIVEKIT_API_URL, 'https://careflow-livekit.careflow-media.svc:8443');
assert.throws(() => projectMedia(ephemeral, 'other.example.ts.net'));
assert.throws(() =>
  projectMedia({ ...ephemeral, pem: generate().pem }, 'careflow-dev-rtc.example.ts.net'),
);
const original = { JWT_SECRET: 'fixture', DATABASE_URL: 'fixture', BILLING_MODE: 'simulated' };
const enabled = updateFields(original, api, false);
assert.deepEqual(updateFields(enabled, api, false), enabled);
assert.deepEqual(updateFields(enabled, api, true), original);
for (const disable of [true, false]) {
  assert.throws(() => updateFields({ ...enabled, LIVEKIT_API_KEY: 'other' }, api, disable));
}
const [namespace, infra, nodes, workload, livekit] = bootstrap(platform);
assert.equal(namespace.metadata.name, 'careflow-media');
assert.throws(() => bootstrap({ ...platform, role: 'careflow-sandbox-node' }));
assert.throws(() =>
  bootstrap({ ...platform, subnets: [platform.subnets[0], platform.subnets[0]] }),
);
assert.deepEqual(
  infra.spec.clusterResourceWhitelist.map((r) => r.kind),
  ['NodeClass', 'NodePool'],
);
assert.deepEqual(infra.spec.namespaceResourceBlacklist, [{ group: '*', kind: '*' }]);
assert.deepEqual(workload.spec.clusterResourceWhitelist, []);
assert.deepEqual(
  workload.spec.namespaceResourceWhitelist.map((r) => r.kind),
  ['Deployment', 'Service'],
);
for (const app of [nodes, livekit]) {
  assert.equal(app.spec.destination.namespace, namespace.metadata.name);
  assert.equal(app.spec.source.targetRevision, 'main');
  assert.deepEqual(app.spec.syncPolicy.automated, { prune: false, selfHeal: true });
}
function render(app, ...options) {
  const { path, helm } = app.spec.source;
  const input = JSON.stringify(helm?.valuesObject ?? {});
  const yaml = execFileSync(
    'helm',
    ['template', app.metadata.name, path, '-f', '-', ...options],
    { input, encoding: 'utf8', stdio: 'pipe' },
  );
  return parseAllDocuments(yaml).map((doc) => doc.toJS());
}
const apiChart = render(
  { metadata: { name: 'careflow' }, spec: { source: { path: 'infra/chart' } } },
  '--set',
  'syncedSecrets=true,queueURL=https://example.test,image=careflow@sha256:' + 'a'.repeat(64),
);
const projection = apiChart.filter((item) =>
  item.spec?.template?.spec.volumes?.some((v) => v.projected),
);
for (const [enabled, overrides] of [
  [true, ''],
  [false, ',devSpeech=false'],
  [false, ',local=true'],
  [false, ',syncedSecrets=false'],
  [false, ',queueURL=https://example.test/other'],
]) {
  const chart = render(
    { metadata: { name: 'careflow' }, spec: { source: { path: 'infra/chart' } } },
    '--set',
    'devTelemetry=true,syncedSecrets=true,queueURL=https://example.test/careflow-sandbox-activity,image=careflow@sha256:' +
      'a'.repeat(64) +
      overrides,
  );
  assert.deepEqual(
    chart
      .filter((item) =>
        item.spec?.template?.spec.containers.some((c) =>
          c.env?.some((e) => e.name === 'CAREFLOW_DEV_SPEECH' && e.value === 'enabled'),
        ),
      )
      .map((item) => item.metadata.name),
    enabled ? ['careflow-api'] : [],
  );
}
assert.deepEqual(
  projection.map((item) => item.metadata.name),
  ['careflow-api'],
);
assert.deepEqual(projection[0].spec.template.spec.volumes[0].projected.sources, [
  { configMap: { name: 'careflow-rds-ca' } },
  {
    secret: {
      name: 'careflow-api-synced',
      optional: true,
      items: [{ key: 'LIVEKIT_CERT', path: 'livekit.pem' }],
    },
  },
]);
const resources = render(nodes);
assert.equal(resources.length, 2);
const node = resources.find((r) => r.kind === 'NodeClass');
const pool = resources.find((r) => r.kind === 'NodePool');
assert.equal(pool.metadata.name, 'careflow-media');
assert.equal(node.metadata.name, 'careflow-media');
assert.equal(node.spec.role, platform.role);
assert.equal(node.spec.advancedNetworking.associatePublicIPAddress, false);
assert.deepEqual(node.spec.securityGroupSelectorTerms, [{ id: platform.securityGroup }]);
assert.deepEqual(
  node.spec.subnetSelectorTerms,
  platform.subnets.map((id) => ({ id })),
);
const template = pool.spec.template.spec;
assert.equal(template.nodeClassRef.name, node.metadata.name);
assert.deepEqual(template.taints, [
  { key: 'careflow.dev/media', value: 'true', effect: 'NoSchedule' },
]);
assert.equal(pool.spec.disruption.consolidationPolicy, 'WhenEmpty');
assert.deepEqual(
  template.requirements.find((r) => r.key === 'karpenter.sh/capacity-type').values,
  ['on-demand'],
);
const defaults = render(livekit);
const idle = defaults.find((resource) => resource.kind === 'Deployment');
assert.equal(idle.spec.replicas, 0);
const idleConfig = idle.spec.template.spec.containers[0].env.find(
  (e) => e.name === 'LIVEKIT_CONFIG',
);
assert.equal(parse(idleConfig.value).rtc.advertise_internal_ip, false);
assert.equal(defaults.length, 3);
assert(defaults.every((r) => r.kind !== 'Ingress' && !r.metadata.annotations));
// Neither a Terraform output nor a Helm string should opt Dev in to networking.
assert.deepEqual(bootstrap({ ...platform, privateTransport: true }), bootstrap(platform));
assert.throws(() => render(livekit, '--set-string', 'privateTransport=false'), /schema/i);
const [, , , transportProject, transportApp] = bootstrap(platform, { privateTransport: true });
assert.deepEqual(transportProject.spec.namespaceResourceWhitelist, [
  ...workload.spec.namespaceResourceWhitelist,
  { group: 'networking.k8s.io', kind: 'Ingress' },
]);
assert.deepEqual(transportProject.spec.clusterResourceWhitelist, []);
const transport = render(transportApp);
const resource = (name) =>
  transport.find((r) => r.metadata.name === name && r.kind === 'Service');
const ice = resource('careflow-livekit-ice');
const ingress = transport.find((r) => r.kind === 'Ingress');
assert.equal(transport.length, 4);
assert.deepEqual(
  transport.find((r) => r.kind === 'Deployment'),
  idle,
);
for (const svc of defaults.filter((r) => r.kind === 'Service')) {
  assert.deepEqual(resource(svc.metadata.name).spec, svc.spec);
}
assert.equal(resource('careflow-livekit').metadata.annotations, undefined);
assert.deepEqual(ice.metadata.annotations, {
  'tailscale.com/expose': 'true',
  'tailscale.com/hostname': 'careflow-dev-ice',
  'tailscale.com/tags': 'tag:careflow-dev-ice',
});
assert.deepEqual(
  ice.spec.ports.map((p) => [p.protocol, p.port]),
  [
    ['TCP', 7881],
    ['UDP', 7882],
  ],
);
assert.deepEqual(ingress.metadata.annotations, { 'tailscale.com/tags': 'tag:careflow-dev' });
assert.deepEqual(ingress.spec, {
  ingressClassName: 'tailscale',
  tls: [{ hosts: ['careflow-dev-rtc'] }],
  rules: [
    {
      http: {
        paths: [
          {
            path: '/rtc',
            pathType: 'Prefix',
            backend: { service: { name: 'careflow-livekit', port: { number: 7880 } } },
          },
        ],
      },
    },
  ],
});
for (const args of [
  'replicas=1',
  'replicas=1,tailnetIP=100.64.0.1',
  'replicas=1,privateTransport=true,tailnetIP=203.0.113.1',
  'replicas=2,tailnetIP=100.64.0.1',
  'image=livekit/livekit-server:latest',
]) {
  assert.throws(() => render(livekit, '--set', args), /schema/i);
}
const iceIP = '100.64.0.1';
assert.throws(() => bootstrap(platform, { ice: iceIP }));
for (const ice of ['', '100.63.0.1', '100.128.1.2', '100.64.0.256', '127.0.0.1']) {
  assert.throws(() => bootstrap(platform, { privateTransport: true, ice }));
}
const active = render(bootstrap(platform, { privateTransport: true, ice: iceIP })[4]);
assert.equal(active.length, 4);
assert.deepEqual(
  active.find((r) => r.kind === 'Ingress'),
  ingress,
);
const deployment = active.find((r) => r.kind === 'Deployment');
assert.equal(deployment.spec.replicas, 1);
assert.equal(deployment.spec.strategy.type, 'Recreate');
const pod = deployment.spec.template.spec;
assert.equal(pod.nodeSelector['karpenter.sh/nodepool'], pool.metadata.name);
assert.deepEqual(pod.tolerations, [{ ...template.taints[0], operator: 'Equal' }]);
assert.equal(pod.hostNetwork, true);
assert.equal(pod.hostPID ?? false, false);
assert.equal(pod.hostIPC ?? false, false);
assert.deepEqual(pod.volumes, [
  {
    name: 'management-tls',
    secret: {
      secretName: 'careflow-livekit',
      items: [
        { key: 'tls.crt', path: 'tls.crt' },
        { key: 'tls.key', path: 'tls.key' },
      ],
    },
  },
  { name: 'proxy-temp', emptyDir: { medium: 'Memory', sizeLimit: '8Mi' } },
]);
assert.equal(pod.initContainers, undefined);
assert.equal(pod.containers.length, 2);
assert.equal(pod.automountServiceAccountToken, false);
assert(pod.terminationGracePeriodSeconds > 3600);
assert.equal(pod.securityContext.runAsNonRoot, true);
const [container, gateway] = pod.containers;
assert.equal(container.volumeMounts, undefined);
assert.equal(gateway.env, undefined);
assert.deepEqual(gateway.securityContext, container.securityContext);
assert.match(gateway.image, /^nginx:[^@]+@sha256:[0-9a-f]{64}$/);
assert.equal(gateway.volumeMounts.find((m) => m.name === 'management-tls').readOnly, true);
assert.deepEqual(
  gateway.ports.map((p) => [p.containerPort, p.hostPort, p.protocol]),
  [
    [7880, 7880, 'TCP'],
    [8443, 8443, 'TCP'],
  ],
);
assert.match(gateway.args[0], /listen 8443 ssl;/);
assert.match(gateway.args[0], /CreateRoom\|DeleteRoom/);
const internal = gateway.args[0].split('listen 8443 ssl;')[1];
assert.ok(internal.includes('location ~ ^/rtc(/v1)?$'));
assert.ok(internal.includes('if ($http_upgrade != "websocket") { return 404; }'));
assert.ok(!internal.includes('location /rtc'));
assert.deepEqual(
  container.ports.map(({ containerPort, hostPort, protocol }) => [
    containerPort,
    hostPort,
    protocol,
  ]),
  [
    [7881, 7881, 'TCP'],
    [7882, 7882, 'UDP'],
  ],
);
assert.equal(container.securityContext.readOnlyRootFilesystem, true);
assert.equal(container.securityContext.privileged ?? false, false);
assert.equal(
  container.image,
  parse(readFileSync('compose.yaml', 'utf8')).services.livekit.image,
);
assert.deepEqual(container.securityContext.capabilities.drop, ['ALL']);
assert.equal(container.securityContext.allowPrivilegeEscalation, false);
assert.deepEqual(container.env.find((e) => e.name === 'LIVEKIT_KEYS').valueFrom.secretKeyRef, {
  name: 'careflow-livekit',
  key: 'keys',
});
const config = parse(container.env.find((e) => e.name === 'LIVEKIT_CONFIG').value);
assert.equal(config.port, 7790);
assert.deepEqual(config.bind_addresses, ['127.0.0.1']);
assert.deepEqual(config.room, { auto_create: false, max_participants: 2 });
assert.deepEqual(config.rtc, {
  node_ip: '100.64.0.1',
  use_external_ip: false,
  advertise_internal_ip: true,
  udp_port: 7882,
  tcp_port: 7881,
});
for (const svc of active.filter((r) => r.kind === 'Service')) {
  assert.equal(svc.spec.type, 'ClusterIP');
  assert.deepEqual(svc.metadata.annotations, resource(svc.metadata.name).metadata.annotations);
  assert.deepEqual(svc.spec.selector, deployment.spec.selector.matchLabels);
  const expected = svc.metadata.name.endsWith('-ice')
    ? [config.rtc.tcp_port, config.rtc.udp_port]
    : [7880, 8443];
  assert.deepEqual(
    svc.spec.ports.map((p) => p.port),
    expected,
  );
  for (const port of svc.spec.ports) {
    const host = pod.containers.flatMap((c) => c.ports).find((p) => p.name === port.targetPort);
    assert.equal(port.port, host.hostPort);
    assert.equal(port.protocol, host.protocol);
  }
}
console.log('Private media bootstrap, scheduling, activation guards and transport checked.');

// An opt-in admission check. No provisioning, sync, credentials or media traffic.
if (['--eks', '--eks-transport'].includes(process.argv[2])) {
  assert(!process.env.CI, 'Only run the server check from the Dev operator workstation');
  const context = await sandboxContext(run, selectedContext());
  const dir = mkdtempSync(join(tmpdir(), 'careflow-admission-'));
  try {
    const file = join(dir, 'media.json');
    // A dry-run Namespace is never created. Validate namespaced resources in
    // default, with explicit namespaces on the Argo objects.
    // Transport admission requires the already bootstrapped media namespace.
    const items =
      process.argv[2] === '--eks-transport'
        ? [
            transportProject,
            transportApp,
            ...[ice, ingress].map((item) => ({
              ...item,
              metadata: { ...item.metadata, namespace: namespace.metadata.name },
            })),
          ]
        : [
            ...bootstrap(platform),
            ...resources,
            ...defaults.map((item) => ({
              ...item,
              metadata: { ...item.metadata, namespace: 'default' },
            })),
          ];
    writeFileSync(file, JSON.stringify({ apiVersion: 'v1', kind: 'List', items }));
    const accepted = await run('kubectl', [
      '--context',
      context,
      'apply',
      '--dry-run=server',
      '--server-side',
      '--field-manager=careflow-media-bootstrap',
      '--validate=strict',
      '-f',
      file,
      '-o',
      'name',
    ]);
    assert.equal(accepted.split(/\r?\n/).length, items.length);
    console.log('Dev server dry-run only:\n' + accepted);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
