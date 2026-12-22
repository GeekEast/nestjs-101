import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseAllDocuments } from 'yaml';
import { project, renderCatalog } from './backstage-data.mjs';

test('Workload projection keeps only CareFlow status and safe container identity', () => {
  const pod = {
    kind: 'Pod',
    metadata: {
      namespace: 'careflow',
      name: 'careflow-api-pod',
      labels: { app: 'careflow-api', extra: 'sensitive' },
      annotations: { auth: 'sensitive' },
    },
    spec: {
      containers: [
        { name: 'api', image: 'sensitive/registry:1', env: [{ value: 'sensitive' }] },
      ],
    },
    status: {
      podIP: 'sensitive',
      containerStatuses: [
        {
          name: 'api',
          restartCount: 3,
          ready: false,
          state: { waiting: { reason: 'CrashLoopBackOff', message: 'sensitive' } },
        },
      ],
    },
  };
  const out = project([
    pod,
    { ...pod, kind: 'Secret' },
    { ...pod, metadata: { ...pod.metadata, namespace: 'other' } },
    { ...pod, metadata: { ...pod.metadata, name: 'unrelated' } },
  ]);
  assert.equal(out.pods.length, 1);
  assert.equal(
    out.pods[0].status.containerStatuses[0].state.waiting.reason,
    'CrashLoopBackOff',
  );
  assert.doesNotMatch(JSON.stringify(out), /sensitive|Secret/);
});

test('Portal extends the validated catalog with the offline contract and package edges', () => {
  const read = (f) => readFileSync(f, 'utf8');
  const files = ['apps/api', 'apps/web', 'packages/api-client', 'packages/contracts'].map(
    (d) => d + '/package.json',
  );
  const source = { files, read };
  assert.throws(() => renderCatalog(source, {}, [], {}), /Missing cloud/);
  const contract = {
    openapi: '3.0.3',
    paths: { '/appointments': {}, '/waiting-room/join': {} },
  };
  const load = (links, snapshot) =>
    parseAllDocuments(renderCatalog(source, contract, links, snapshot)).map((d) => d.toJS());
  const items = load([], { resources: null });
  const get = (name) => items.find((i) => i.metadata.name === name);
  assert.deepEqual(JSON.parse(get('careflow-rest').spec.definition), contract);
  assert.equal(get('careflow').metadata.links, undefined);
  assert.equal(get('careflow').metadata.annotations['backstage.io/techdocs-ref'], 'dir:.');
  assert.ok(get('careflow-web').spec.dependsOn.includes('component:careflow-api-client'));
  const live = load(
    [{ name: 'Grafana', url: 'https://example.invalid/d/careflow', probe: 'omit' }],
    {
      timestamp: 123,
      resources: project([
        {
          kind: 'Deployment',
          metadata: { namespace: 'careflow', name: 'careflow-api' },
          spec: { replicas: 2 },
          status: { readyReplicas: 1 },
        },
      ]),
    },
  );
  const system = live.find((i) => i.kind === 'System');
  assert.equal(system.metadata.annotations['careflow.dev/replicas'], 'api 1/2');
  assert.deepEqual(system.metadata.links, [
    { title: 'Grafana', url: 'https://example.invalid/d/careflow' },
  ]);
});
