import { readFileSync } from 'node:fs';
import { stringify } from 'yaml';

// Render a pinned lab release or the one-time Dev reconciliation resources.
const { repository, queue, region } = JSON.parse(readFileSync(0, 'utf8'));
const [targetRevision, digest] = process.argv.slice(2);
import { portals } from '../ci/components.mjs';
const portal = portals.find((name) => digest === '--' + name);
const webName = 'careflow-' + portal;
const web = targetRevision === '--gitops' && Boolean(portal) && process.argv.length === 4;
const authorization =
  targetRevision === '--gitops' &&
  process.argv.length === 4 &&
  new Map([
    ['--project-authorization', 'project'],
    ['--enforce-authorization', 'enforce'],
  ]).get(digest);
const workflows =
  !!authorization ||
  (targetRevision === '--gitops' && digest === '--workflows' && process.argv.length === 4);
const operations =
  workflows ||
  (targetRevision === '--gitops' && digest === '--operations' && process.argv.length === 4);
const gitops =
  web || operations || (targetRevision === '--gitops' && process.argv.length === 3);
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
  project: web ? webName : gitops ? 'careflow-dev' : 'default',
  source: {
    repoURL,
    targetRevision: gitops ? '{{ .revision }}' : targetRevision,
    path: web ? 'infra/web' : 'infra/chart',
    helm: {
      valuesObject: {
        image: repository + '@' + (gitops ? '{{ .digest }}' : digest),
        ...(portal && { portal, progressive: true, revision: '{{ .revision }}' }),
        ...(web ? {} : { region, queueURL: queue }),
        local: false,
        ...(workflows ? { devWorkflows: true } : {}),
        ...(authorization ? { devAuthorization: authorization } : {}),
        ...(operations ? { devTelemetry: true, syncedSecrets: true } : {}),
      },
    },
  },
  destination,
  ...(web && {
    ignoreDifferences: [
      {
        group: '',
        kind: 'Service',
        jsonPointers: ['/spec/selector/rollouts-pod-template-hash'],
      },
    ],
  }),
  syncPolicy: {
    automated: { prune: false, selfHeal: true },
    ...(web && { syncOptions: ['RespectIgnoreDifferences=true'] }),
  },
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
  const metadata = { name: spec.project, namespace: 'argocd' };
  const project = {
    apiVersion,
    kind: 'AppProject',
    metadata,
    spec: {
      sourceRepos: [repoURL],
      destinations: [destination],
      namespaceResourceWhitelist: web
        ? [
            { group: '', kind: 'Service' },
            { group: 'argoproj.io', kind: 'Rollout' },
          ]
        : [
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
            files: [
              {
                path: web
                  ? 'infra/environments/dev/' + portal + '-release.json'
                  : 'infra/environments/dev/release.json',
              },
            ],
          },
        },
      ],
      template: { metadata: { name: web ? webName : 'careflow' }, spec },
      syncPolicy: { applicationsSync: 'create-update', preserveResourcesOnDeletion: true },
    },
  };
  process.stdout.write(stringify(project) + '---\n' + stringify(applicationSet));
}
