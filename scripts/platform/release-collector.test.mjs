import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';
import { cycle, sample } from './release-collector.mjs';
import { discover, recordSample, reconcileTraces } from './release-history.mjs';

const time = (s) => new Date(1700000000000 + s * 1000).toISOString();
const revision = 'a'.repeat(40),
  digest = 'sha256:' + 'c'.repeat(64);
const target = 'abc123',
  name = 'careflow-patient',
  key = 'rollouts-pod-template-hash';
const selector = { app: name + '-bg', [key]: target };
const annotations = { 'careflow.io/revision': revision };
const portal = 'patient';
function objects() {
  const controller = {
    kind: 'Rollout',
    metadata: { name, generation: 2, uid: 'one' },
    spec: {
      replicas: 1,
      strategy: { blueGreen: { activeService: name } },
      template: {
        metadata: { annotations },
        spec: { containers: [{ image: 'image@' + digest }] },
      },
    },
    status: {
      observedGeneration: '2',
      stableRS: target,
      currentPodHash: target,
      phase: 'Healthy',
      readyReplicas: 1,
      availableReplicas: 1,
      updatedReplicas: 1,
      blueGreen: { prePromotionAnalysisRunStatus: { name: 'candidate', status: 'Successful' } },
      conditions: [
        {
          type: 'Healthy',
          status: 'True',
          reason: 'RolloutHealthy',
          lastTransitionTime: time(150),
        },
      ],
    },
  };
  const service = { kind: 'Service', metadata: { name }, spec: { selector: { ...selector } } };
  const pods = [
    {
      kind: 'Pod',
      metadata: { name: name + '-1', annotations, labels: selector },
      status: { phase: 'Running', containerStatuses: [{ imageID: digest, ready: true }] },
    },
  ];
  const app = {
    health: { status: 'Healthy' },
    sync: { status: 'Synced', revision },
    operationState: { phase: 'Succeeded', syncResult: { revision } },
  };
  const runs = [
    {
      metadata: {
        name: 'candidate',
        labels: { ...selector, 'rollout-type': 'PrePromotion' },
        ownerReferences: [{ kind: 'Rollout', controller: true, uid: 'one' }],
      },
      spec: { args: [{ name: 'candidate-hash', value: target }] },
      status: { phase: 'Successful', startedAt: time(120), completedAt: time(145) },
    },
  ];
  return [controller, service, pods, app, runs];
}

test('recover controller clocks only for the verified active selector, pods and owned analysis', () => {
  const receipt = sample(portal, ...objects());
  assert.equal(receipt.healthyAt, time(150));
  assert.equal(receipt.progressingAt, time(120));
  for (const corrupt of [
    ([r]) => r.metadata.generation++,
    ([, s]) => (s.spec.selector[key] = 'old'),
    ([, , pods]) => (pods[0].status.containerStatuses[0].imageID = 'old'),
    ([, , , app]) => (app.operationState.syncResult.revision = 'old'),
    ([, , , , runs]) => (runs[0].metadata.ownerReferences[0].uid = 'old'),
    ([, , , , runs]) => (runs[0].spec.args[0].value = 'old'),
    ([, , , , runs]) => (runs[0].status.completedAt = time(151)),
  ]) {
    const args = objects();
    corrupt(args);
    assert.equal(sample(portal, ...args), undefined);
  }
});

test('sampling survives typed PodList items, restart, a stale write and one unavailable portal', async () => {
  let cm = { metadata: { resourceVersion: '1' } };
  let conflict = true,
    writes = 0;
  const [r, s, p, a, ar] = objects();
  const io = async (path, value) => {
    if (path.endsWith('/release-history')) {
      if (value) {
        if (conflict) throw Error('Conflict');
        assert.equal(value.metadata.resourceVersion, cm.metadata.resourceVersion);
        cm = { ...value, metadata: { resourceVersion: String(++writes + 1) } };
      }
      return JSON.parse(JSON.stringify(cm));
    }
    if (path.includes('clinician')) throw Error('Offline');
    if (path.includes('support')) return { status: { phase: 'Progressing' } };
    if (path.includes('/rollouts/')) return r;
    if (path.includes('/services/')) return s;
    if (path.includes('/applications/')) return { status: a };
    if (path.includes('/pods?')) return { items: p.map((v) => ({ ...v, kind: undefined })) };
    if (path.includes('/analysisruns?')) return { items: ar };
    throw Error('Unexpected path');
  };
  const noGit = async () => {
    throw Error('Throttled');
  };
  await assert.rejects(cycle(io, noGit, 0), /Conflict/);
  conflict = false;
  const first = await cycle(io, noGit, 0);
  assert.equal(first.githubUnavailable, true);
  assert.deepEqual(first.unavailable, ['clinician', 'api']);
  assert.equal(first.samples.length, 1);
  assert.deepEqual(await cycle(io, noGit, 10), first);
  assert.equal(writes, 1);
  const restored = await cycle(
    io,
    async (state) => {
      state.checkedAt = time(0);
    },
    180001,
  );
  assert.equal(restored.githubUnavailable, undefined);
  assert.equal(restored.samples.length, 1);
});

test('reject bad bundles, retain at most 150 receipts and never attach a later switch to a prior pin', () => {
  const args = objects();
  args[0].status.phase = 'Degraded';
  args[0].status.blueGreen.prePromotionAnalysisRunStatus.status = 'Failed';
  args[4][0].status.phase = 'Failed';
  const record = {
    portal,
    source: revision,
    digest,
    selected: time(90),
    pin: '1'.repeat(40),
    state: 'Unobserved',
  };
  const state = {
    samples: [],
    rows: [record, { ...record, pin: '2'.repeat(40), selected: time(50) }],
  };
  recordSample(state, sample(portal, ...args));
  reconcileTraces(state);
  assert.equal(record.state, 'Rejected');
  assert.equal(record.healthyAt, undefined);
  assert.equal(state.rows[1].state, 'Unobserved');
  for (let n = 0; n < 180; n++)
    recordSample(state, { ...state.samples[0], progressingAt: time(n) });
  assert.equal(state.samples.length, 150);
});

test('a broken GitHub read is retried independently of completed and failed runs', async () => {
  const run = {
    id: 1,
    head_branch: 'main',
    head_sha: revision,
    run_attempt: 1,
    created_at: time(0),
    event: 'push',
    status: 'completed',
    path: '.github/workflows/publish-web.yml',
    conclusion: 'failure',
  };
  const state = { rows: [], runs: [], samples: [], since: time(0) };
  let fail = true,
    calls = 0;
  const read = {
    async api(path) {
      if (path.startsWith('actions/workflows/'))
        return { workflow_runs: [{ ...run, id: 2 }, run] };
      calls++;
      if (path.includes('/2/attempts') && fail) throw Error('Unavailable');
      return { jobs: [{ name: 'publish', conclusion: 'failure', steps: [] }], total_count: 1 };
    },
  };
  await discover(state, read, 0);
  assert.equal(state.rows.length, 0);
  assert.equal(state.runs.length, 2);
  assert.deepEqual(state.runs.find((r) => r.id === 2).gaps, ['metadata']);
  fail = false;
  await discover(state, read, 1000);
  assert.equal(calls, 2);
  await discover(state, read, 180000);
  assert.equal(calls, 3);
  assert.ok(state.runs.every((r) => r.outcome === 'failure' && !r.gaps.length));
});

test('history identity can only update its one ConfigMap, outside the admission identity', () => {
  const objects = parseAllDocuments(
    readFileSync('infra/release-platform/collector-access.yaml', 'utf8'),
  ).map((d) => d.toJS());
  const grants = objects.filter((o) => o.kind === 'RoleBinding');
  assert.equal(grants.length, 3);
  for (const binding of grants) {
    assert.deepEqual(binding.subjects, [
      { kind: 'ServiceAccount', name: 'release-collector', namespace: 'careflow-dev-release' },
    ]);
    assert.equal(binding.roleRef.kind, 'Role');
    const role = objects.find(
      (o) =>
        o.kind === 'Role' &&
        o.metadata.namespace === binding.metadata.namespace &&
        o.metadata.name === binding.roleRef.name,
    );
    for (const rule of role.rules) {
      if (role.metadata.namespace === 'careflow-dev-release')
        assert.deepEqual(rule, {
          apiGroups: [''],
          resources: ['configmaps'],
          resourceNames: ['release-history'],
          verbs: ['get', 'update'],
        });
      else {
        assert.ok(rule.verbs.every((v) => ['get', 'list'].includes(v)));
        assert.ok(
          rule.resources.every((r) =>
            [
              'deployments',
              'jobs',
              'pods',
              'analysisruns',
              'services',
              'rollouts',
              'applications',
            ].includes(r),
          ),
        );
      }
    }
  }
  assert.ok(!objects.some((o) => o.kind.startsWith('Cluster')));
});
