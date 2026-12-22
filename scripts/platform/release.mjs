import { readFileSync } from 'node:fs';
import { stringify } from 'yaml';

// Render a pinned lab release or the one-time Dev reconciliation resources.
const { repository, queue, region } = JSON.parse(readFileSync(0, 'utf8'));
const [targetRevision, digest] = process.argv.slice(2);
const operations =
  targetRevision === '--gitops' && digest === '--operations' && process.argv.length === 4;
const gitops = operations || (targetRevision === '--gitops' && process.argv.length === 3);
if (
  !gitops &&
  (!/^[0-9a-f]{40}$/.test(targetRevision) || !/^sha256:[0-9a-f]{64}$/.test(digest))
)
  throw new Error('Pass the full Git commit and image digest');
if (
  region !== 'ap-southeast-2' ||
  !/^\d{12}$/.test(repository.split('.')[0]) ||
  repository !==
    repository.split('.')[0] + '.dkr.ecr.' + region + '.amazonaws.com/careflow-sandbox' ||
  queue !==
    'https://sqs.' +
      region +
      '.amazonaws.com/' +
      repository.split('.')[0] +
      '/careflow-sandbox-activity'
)
  throw new Error('Check ECR and SQS sandbox outputs');
const repoURL = 'https://github.com/GeekEast/nestjs-101.git';
const destination = { server: 'https://kubernetes.default.svc', namespace: 'careflow' };
const spec = {
  project: gitops ? 'careflow-dev' : 'default',
  source: {
    repoURL,
    targetRevision: gitops ? '{{ .revision }}' : targetRevision,
    path: 'infra/chart',
    helm: {
      valuesObject: {
        image: repository + '@' + (gitops ? '{{ .digest }}' : digest),
        region,
        queueURL: queue,
        local: false,
        ...(operations ? { devTelemetry: true, syncedSecrets: true } : {}),
      },
    },
  },
  destination,
  syncPolicy: { automated: { prune: false, selfHeal: true } },
};
const apiVersion = 'argoproj.io/v1alpha1';
if (!gitops) {
  process.stdout.write(
    stringify({
      apiVersion,
      kind: 'Application',
      metadata: { name: 'careflow', namespace: 'argocd' },
      spec,
    }),
  );
} else {
  const metadata = { name: 'careflow-dev', namespace: 'argocd' };
  const project = {
    apiVersion,
    kind: 'AppProject',
    metadata,
    spec: {
      sourceRepos: [repoURL],
      destinations: [destination],
      namespaceResourceWhitelist: [
        { group: '', kind: 'Service' },
        { group: '', kind: 'ServiceAccount' },
        { group: 'apps', kind: 'Deployment' },
        { group: 'batch', kind: 'Job' },
        { group: 'policy', kind: 'PodDisruptionBudget' },
      ],
    },
  };
  const applicationSet = {
    apiVersion,
    kind: 'ApplicationSet',
    metadata,
    spec: {
      goTemplate: true,
      goTemplateOptions: ['missingkey=error'],
      generators: [
        {
          git: {
            repoURL,
            revision: 'main',
            files: [{ path: 'infra/environments/dev/release.json' }],
          },
        },
      ],
      template: { metadata: { name: 'careflow' }, spec },
      syncPolicy: { applicationsSync: 'create-update', preserveResourcesOnDeletion: true },
    },
  };
  process.stdout.write(stringify(project) + '---\n' + stringify(applicationSet));
}
