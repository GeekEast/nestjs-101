import { readFileSync } from 'node:fs';
import { stringify } from 'yaml';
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
const source = (path, extra = {}) => ({
  repoURL,
  targetRevision: 'main',
  path,
  helm: {
    valuesObject: {
      repository,
      number: '{{ .number }}',
      revision: '{{ .head_sha }}',
      ...extra,
    },
  },
});
const set = manifest('ApplicationSet', {
  goTemplate: true,
  goTemplateOptions: ['missingkey=error'],
  generators: [
    {
      pullRequest: {
        github: { owner: 'GeekEast', repo: 'nestjs-101', labels: ['preview', 'preview-ready'] },
        filters: [{ targetBranchMatch: '^main$' }],
        requeueAfterSeconds: 150,
      },
      selector: { matchLabels: { author: 'GeekEast' } },
    },
  ],
  syncPolicy: { preserveResourcesOnDeletion: false },
  template: {
    metadata: {
      name: 'careflow-pr-{{ .number }}',
      finalizers: ['resources-finalizer.argocd.argoproj.io'],
    },
    spec: {
      project: name,
      destination,
      sources: [source('infra/preview'), source('infra/web', { preview: true })],
      syncPolicy: { automated: { prune: true, selfHeal: true } },
    },
  },
});
process.stdout.write(project + '---\n' + set);
