import { readFileSync } from 'node:fs';
import { stringify } from 'yaml';

// Render only. Applying this Application is a separate, reviewed operation.
const { repository, queue, region } = JSON.parse(readFileSync(0, 'utf8'));
const [targetRevision, digest] = process.argv.slice(2);
if (!/^[0-9a-f]{40}$/.test(targetRevision) || !/^sha256:[0-9a-f]{64}$/.test(digest))
  throw new Error('Pass the full Git commit and image digest');
if (
  !/^[a-z]{2}-[a-z]+-[0-9]+$/.test(region) ||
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
process.stdout.write(
  stringify({
    apiVersion: 'argoproj.io/v1alpha1',
    kind: 'Application',
    metadata: { name: 'careflow', namespace: 'argocd' },
    spec: {
      project: 'default',
      source: {
        repoURL: 'https://github.com/GeekEast/nestjs-101.git',
        targetRevision,
        path: 'infra/chart',
        helm: {
          valuesObject: {
            image: repository + '@' + digest,
            region,
            queueURL: queue,
            local: false,
          },
        },
      },
      destination: { server: 'https://kubernetes.default.svc', namespace: 'careflow' },
      syncPolicy: { automated: { prune: false, selfHeal: true } },
    },
  }),
);
