import { readFileSync } from 'node:fs';
import { stringify } from 'yaml';
const records = process.argv[2] === '--records';
if (process.argv.length !== (records ? 3 : 2)) throw Error('Expected no options or --records');
const { repository, region } = JSON.parse(readFileSync(0, 'utf8'));
if (
  region !== 'ap-southeast-2' ||
  !/^\d{12}\.dkr\.ecr\.ap-southeast-2\.amazonaws\.com\/careflow-sandbox$/.test(repository)
)
  throw Error('Expected the Dev sandbox registry');
const repoURL = 'https://github.com/GeekEast/nestjs-101.git';
const name = 'careflow-previews';
const destination = { server: 'https://kubernetes.default.svc', namespace: name };
const manifest = (kind, spec) =>
  stringify({
    apiVersion: 'argoproj.io/v1alpha1',
    kind,
    metadata: { name, namespace: 'argocd' },
    spec,
  });
const project = manifest('AppProject', {
  sourceRepos: [repoURL],
  destinations: [destination],
  clusterResourceWhitelist: [],
  namespaceResourceWhitelist: [
    { group: '', kind: 'ConfigMap' },
    { group: '', kind: 'Service' },
    { group: 'apps', kind: 'Deployment' },
    { group: 'networking.k8s.io', kind: 'NetworkPolicy' },
  ],
});
const eligible = {
  pullRequest: {
    github: { owner: 'GeekEast', repo: 'nestjs-101', labels: ['preview', 'preview-ready'] },
    filters: [{ targetBranchMatch: '^main$' }],
    requeueAfterSeconds: 150,
  },
  selector: { matchLabels: { author: 'GeekEast' } },
};
// A Git file generator parses every matching file in the shared reconcile.
// Directory segments are data only. Each Helm render validates its own values.
const release = {
  git: {
    repoURL,
    revision: 'preview-state',
    directories: [{ path: 'rollouts/{{ .number }}/*/*/*' }],
    requeueAfterSeconds: 150,
  },
};
const source = (path, component) => ({
  repoURL,
  targetRevision: 'main',
  path,
  helm: {
    valuesObject: {
      repository,
      number: '{{ .number }}',
      ...(records
        ? {
            revision: '{{ index .path.segments 2 }}',
            record: {
              number: '{{ index .path.segments 1 }}',
              digest:
                component === 'api'
                  ? 'sha256:{{ index .path.segments 3 }}'
                  : 'sha256:{{ index .path.segments 4 }}',
            },
          }
        : { revision: '{{ .head_sha }}' }),
      ...(component === 'web' && { preview: true }),
    },
  },
});
const set = manifest('ApplicationSet', {
  goTemplate: true,
  goTemplateOptions: ['missingkey=error'],
  generators: [records ? { matrix: { generators: [eligible, release] } } : eligible],
  syncPolicy: { preserveResourcesOnDeletion: false },
  template: {
    metadata: {
      name: 'careflow-pr-{{ .number }}',
      ...(records && {
        annotations: { 'careflow.dev/release-head': '{{ index .path.segments 2 }}' },
      }),
      finalizers: ['resources-finalizer.argocd.argoproj.io'],
    },
    spec: {
      project: name,
      destination,
      sources: [source('infra/preview', 'api'), source('infra/web', 'web')],
      syncPolicy: { automated: { prune: true, selfHeal: true } },
    },
  },
});
process.stdout.write(project + '---\n' + set);
