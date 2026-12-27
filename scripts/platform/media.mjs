import { readFileSync } from 'node:fs';
import { stringify } from 'yaml';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

// Operator bootstrap only. Keep subnet and security group IDs outside Git.
// Do not forward arbitrary Terraform values (especially workload overrides).
export function bootstrap({ role, subnets, securityGroup }, { privateTransport = false } = {}) {
  assert.equal(typeof privateTransport, 'boolean');
  assert.equal(role, 'careflow-sandbox-media');
  assert.match(securityGroup, /^sg-[0-9a-f]{17}$/);
  assert(Array.isArray(subnets) && new Set(subnets).size === 2 && subnets.length === 2);
  for (const subnet of subnets) assert.match(subnet, /^subnet-[0-9a-f]{17}$/);
  const repoURL = 'https://github.com/GeekEast/nestjs-101.git';
  const namespace = 'careflow-media';
  const destination = { server: 'https://kubernetes.default.svc', namespace };
  const apiVersion = 'argoproj.io/v1alpha1';
  function application(name, path, permissions, helm) {
    const metadata = { name, namespace: 'argocd' };
    return [
      {
        apiVersion,
        kind: 'AppProject',
        metadata,
        spec: {
          sourceRepos: [repoURL],
          destinations: [destination],
          ...permissions,
        },
      },
      {
        apiVersion,
        kind: 'Application',
        metadata,
        spec: {
          project: name,
          source: { repoURL, targetRevision: 'main', path, ...(helm && { helm }) },
          destination,
          syncPolicy: { automated: { prune: false, selfHeal: true } },
        },
      },
    ];
  }
  return [
    {
      apiVersion: 'v1',
      kind: 'Namespace',
      metadata: {
        name: namespace,
        labels: {
          'pod-security.kubernetes.io/enforce': 'privileged',
          'pod-security.kubernetes.io/audit': 'restricted',
          'pod-security.kubernetes.io/warn': 'restricted',
        },
      },
    },
    ...application(
      'careflow-media-platform',
      'infra/media-platform',
      {
        clusterResourceWhitelist: [
          { group: 'eks.amazonaws.com', kind: 'NodeClass' },
          { group: 'karpenter.sh', kind: 'NodePool' },
        ],
        namespaceResourceBlacklist: [{ group: '*', kind: '*' }],
      },
      { valuesObject: { role, subnets, securityGroup } },
    ),
    ...application(
      'careflow-livekit',
      'infra/livekit',
      {
        clusterResourceWhitelist: [],
        namespaceResourceWhitelist: [
          { group: 'apps', kind: 'Deployment' },
          { group: '', kind: 'Service' },
          ...(privateTransport ? [{ group: 'networking.k8s.io', kind: 'Ingress' }] : []),
        ],
      },
      privateTransport ? { valuesObject: { privateTransport: true } } : undefined,
    ),
  ];
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  assert(
    args.length === 0 || (args.length === 1 && args[0] === '--private-transport'),
    'Only --private-transport is supported',
  );
  const rendered = bootstrap(JSON.parse(readFileSync(0, 'utf8')), {
    privateTransport: args.length === 1,
  });
  process.stdout.write(rendered.map((item) => stringify(item)).join('---\n'));
}
