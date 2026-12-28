import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { stringify } from 'yaml';

const name = 'careflow-dev-refresh';
const account = readFileSync(0, 'utf8').trim();
const { digest } = JSON.parse(readFileSync('infra/environments/dev/release.json', 'utf8'));
if (!/^\d{12}$/.test(account) || !/^sha256:[0-9a-f]{64}$/.test(digest))
  throw Error('Invalid Dev pin');
const image = account + '.dkr.ecr.ap-southeast-2.amazonaws.com/careflow-sandbox@' + digest;
const code = readFileSync('scripts/platform/refresh-consumer.mjs', 'utf8');
const metadata = { name, namespace: name };
const labels = { app: name };
const volume = { name: 'script' };
const limits = { cpu: '100m', memory: '128Mi' };
const resources = [
  {
    apiVersion: 'v1',
    kind: 'Namespace',
    metadata: { name, labels: { 'pod-security.kubernetes.io/enforce': 'restricted' } },
  },
  { apiVersion: 'v1', kind: 'ServiceAccount', metadata, automountServiceAccountToken: false },
  { apiVersion: 'v1', kind: 'ConfigMap', metadata, data: { 'consumer.mjs': code } },
  {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'NetworkPolicy',
    metadata,
    spec: { podSelector: {}, policyTypes: ['Ingress'], ingress: [] },
  },
  {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata,
    spec: {
      replicas: 1,
      selector: { matchLabels: labels },
      template: {
        metadata: {
          labels,
          annotations: {
            'careflow.dev/script': createHash('sha256').update(code).digest('hex'),
          },
        },
        spec: {
          serviceAccountName: name,
          automountServiceAccountToken: false,
          enableServiceLinks: false,
          securityContext: {
            runAsNonRoot: true,
            runAsUser: 1000,
            seccompProfile: { type: 'RuntimeDefault' },
          },
          containers: [
            {
              name: 'refresh',
              image,
              command: ['node', '/app/refresh/consumer.mjs'],
              env: [
                {
                  name: 'REFRESH_QUEUE',
                  value: 'https://sqs.ap-southeast-2.amazonaws.com/' + account + '/' + name,
                },
              ],
              securityContext: {
                allowPrivilegeEscalation: false,
                readOnlyRootFilesystem: true,
                capabilities: { drop: ['ALL'] },
              },
              resources: { requests: { cpu: '10m', memory: '64Mi' }, limits },
              volumeMounts: [{ ...volume, mountPath: '/app/refresh', readOnly: true }],
            },
          ],
          volumes: [{ ...volume, configMap: { name } }],
        },
      },
    },
  },
];
process.stdout.write(resources.map((r) => stringify(r)).join('---\n'));
