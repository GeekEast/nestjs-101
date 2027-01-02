import assert from 'node:assert/strict';
import { test } from 'node:test';
import { live } from './release-observer.mjs';
import { apiSample, capture } from './release-collector.mjs';
import { discover, publication, reconcileTraces, recordSample } from './release-history.mjs';
import { facts } from './devlake-sync.mjs';
import { rollout, stages } from './release-trace.mjs';

const digest = 'sha256:' + 'a'.repeat(64);
const revision = 'b'.repeat(40);
const pin = 'c'.repeat(40);
const time = (s) => new Date(s * 1000).toISOString();
const spec = {
  replicas: 1,
  template: { spec: { containers: [{ image: 'image@' + digest }] } },
};
function objects() {
  const app = {
    metadata: { name: 'careflow' },
    spec: { source: { helm: { valuesObject: { devAuthorization: 'enabled' } } } },
    status: {
      sync: { revision, status: 'Synced' },
      health: { status: 'Healthy' },
      operationState: {
        phase: 'Succeeded',
        syncResult: { revision },
        startedAt: time(19),
        finishedAt: time(30),
      },
    },
  };
  const job = {
    kind: 'Job',
    metadata: { name: 'careflow-migrate' },
    spec,
    status: {
      startTime: time(20),
      completionTime: time(25),
      succeeded: 1,
      conditions: [{ type: 'Complete', status: 'True' }],
    },
  };
  const controllers = ['api', 'worker', 'relay', 'projection'].map((role, index) => ({
    kind: 'Deployment',
    metadata: { name: 'careflow-' + role, generation: 2 },
    spec,
    status: {
      observedGeneration: 2,
      updatedReplicas: 1,
      availableReplicas: 1,
      readyReplicas: 1,
      conditions: [
        {
          type: 'Progressing',
          status: 'True',
          reason: 'NewReplicaSetAvailable',
          lastUpdateTime: time(29 + index),
        },
      ],
    },
  }));
  const pods = [...controllers, job].map((o) => ({
    kind: 'Pod',
    metadata: { name: o.metadata.name + '-pod' },
    status: {
      phase: o === job ? 'Succeeded' : 'Running',
      containerStatuses: [{ ready: true, imageID: digest }],
    },
  }));
  return [app, job, [...controllers, ...pods]];
}

test('API health waits for the slowest enabled workload and refuses stale evidence', () => {
  const receipt = apiSample(...objects());
  assert.equal(receipt.healthyAt, time(32));
  assert.deepEqual(rollout(pin, revision, digest, time(18), { ...receipt, pin }), {
    state: 'Healthy',
    progress: 7,
    analysis: 7,
    migration: 5,
    healthyAt: time(32),
    ready: { api: 4, worker: 5, relay: 6, projection: 7 },
  });
  for (const change of [
    ([app]) => (app.status.sync.revision = pin),
    ([, job]) => (job.status.startTime = time(17)),
    ([, job]) => (job.status.completionTime = time(33)),
    ([, , os]) => (os[0].status.conditions[0].lastUpdateTime = time(5)),
    ([, , os]) => (os[1].status.observedGeneration = 1),
    ([, , os]) => (os[2].status.availableReplicas = 0),
    ([, , os]) => os.splice(3, 1),
    ([, , os]) => (os[5].status.containerStatuses[0].ready = false),
    ([, , os]) => (os.at(-1).status.containerStatuses[0].imageID = 'other'),
  ]) {
    const args = objects();
    change(args);
    assert.equal(apiSample(...args), undefined);
  }
  const [app, job, os] = objects();
  app.spec.source.helm.valuesObject.devAuthorization = 'disabled';
  const three = apiSample(
    app,
    job,
    os.filter((o) => !o.metadata.name.startsWith('careflow-projection')),
  );
  assert.equal(three.healthyAt, time(31));
  assert.equal(
    rollout(pin, revision, digest, time(18), { ...receipt, pin, healthyAt: time(30) }).state,
    'Unverified',
  );
});

test('file worker contributes to release parity and health when deployed', () => {
  const [app, job, os] = objects();
  const files = os
    .filter((o) => o.metadata.name.startsWith('careflow-projection'))
    .map((o) => {
      const copy = globalThis.structuredClone(o);
      copy.metadata.name = copy.metadata.name.replace('projection', 'files');
      return copy;
    });
  os[0].metadata.annotations = { 'careflow.io/file-worker': 'required' };
  assert.equal(apiSample(app, job, os), undefined);
  const sample = () => apiSample(app, job, [...os, ...files]);
  files[0].status.conditions[0].lastUpdateTime = time(34);
  assert.equal(sample().healthyAt, time(34));
  files[1].status.containerStatuses[0].ready = false;
  assert.equal(sample(), undefined);
  files[1].status.containerStatuses[0].ready = true;
  files[1].status.containerStatuses[0].imageID = 'sha256:' + '7'.repeat(64);
  assert.equal(sample(), undefined);
});

test('hosted admission and history both fetch the required worker and its running pod', async () => {
  const [app, job, os] = objects();
  os[0].metadata.annotations = { 'careflow.io/file-worker': 'required' };
  const files = os
    .filter((o) => o.metadata.name.startsWith('careflow-projection'))
    .map((o) => {
      const copy = globalThis.structuredClone(o);
      copy.metadata.name = copy.metadata.name.replace('projection', 'files');
      return copy;
    });
  const calls = [];
  const read = async (path) => {
    calls.push(path);
    if (path.endsWith('/applications/careflow')) return app;
    if (path.endsWith('/jobs/careflow-migrate')) return job;
    if (path.endsWith('promotions')) return { items: [] };
    if (path.includes('/pods?labelSelector=job-name'))
      return {
        items: [
          {
            ...os.at(-1),
            metadata: {
              name: 'careflow-migrate-pod',
              ownerReferences: [{ controller: true, uid: job.metadata.uid }],
            },
          },
        ],
      };
    if (path.includes('/pods'))
      return {
        items: [
          ...os.filter(
            (o) => o.kind === 'Pod' && !o.metadata.name.startsWith('careflow-migrate'),
          ),
          files[1],
        ],
      };
    return [...os, ...files].find((o) => path.endsWith('/' + o.metadata.name));
  };
  assert.equal((await capture('api', read)).ready.files, time(32));
  assert(calls.some((p) => p.includes('labelSelector=app') && p.includes('careflow-files')));
  const snapshot = await live('patient', 'one', read);
  assert(snapshot.objects.includes(files[0]));
  assert.equal(calls.filter((p) => p.endsWith('/deployments/careflow-files')).length, 2);
  files[1].status.containerStatuses[0].ready = false;
  assert.equal(await capture('api', read), undefined);
});
const run = {
  id: 11,
  head_sha: revision,
  head_branch: 'main',
  path: '.github/workflows/publish-cloud.yml',
  event: 'push',
  run_attempt: 1,
  created_at: time(2),
};
const job = (name, start, steps) => ({
  name,
  run_id: 11,
  run_attempt: 1,
  head_sha: revision,
  conclusion: 'success',
  created_at: time(start - 1),
  started_at: time(start),
  completed_at: time(start + 7),
  steps,
});
const publish = job(
  'publish',
  3,
  ['Build once from the reviewed commit', 'Publish immutable tag and report digest'].map(
    (name, i) => ({
      name,
      started_at: time(4 + i * 2),
      completed_at: time(6 + i * 2),
      conclusion: 'success',
    }),
  ),
);
const propose = job('admit / propose', 12, [
  {
    name: 'Validate and merge the exact promotion',
    started_at: time(17),
    completed_at: time(19),
    conclusion: 'success',
  },
]);

test('a direct API pin needs no portal candidate and its migration rejection survives recovery', async () => {
  const repo = { full_name: 'GeekEast/nestjs-101' };
  const head = 'e'.repeat(40);
  const pulls = [revision, pin].map((merge_commit_sha, i) => ({
    number: i + 1,
    merge_commit_sha,
    created_at: time(0),
    merged_at: time(i ? 18 : 1),
    base: { ref: 'main', repo },
    head: { repo, sha: head, ref: i ? 'automation/promote-dev' : 'source' },
  }));
  const read = {
    api: async (path) => {
      if (path.includes('/jobs?')) return { jobs: [publish, propose], total_count: 2 };
      if (path.startsWith('pulls?')) return pulls;
      assert.equal(path, 'commits/' + pin);
      return {
        sha: pin,
        parents: [{ sha: revision }, { sha: head }],
        files: [{ filename: 'infra/environments/dev/release.json', status: 'modified' }],
      };
    },
    raw: async () => ({ revision, digest }),
  };
  const { rows, gaps } = await publication(read, run);
  assert.deepEqual(gaps, []);
  assert.equal(rows[0].candidate, null);
  assert.equal(rows[0].gate, 0);
  const legacy = stages(run, [publish, { ...propose, name: 'propose' }], 'api', time(18));
  assert.equal(legacy.build, 2);
  const state = { rows, samples: [] };
  const [app, migration] = objects();
  app.status.operationState.phase = 'Failed';
  migration.status = {
    startTime: time(19),
    conditions: [{ type: 'Failed', status: 'True', lastTransitionTime: time(20) }],
  };
  recordSample(state, apiSample(app, migration, []));
  const values = () => facts(rows[0], { mergedDate: time(1) }, { mergedDate: time(18) });
  reconcileTraces(state);
  assert.equal(rows[0].state, 'Rejected');
  assert.equal(values()[18], time(20));
  assert.equal(rows[0].lead, null);
  recordSample(state, apiSample(...objects()));
  reconcileTraces(state);
  assert.equal(rows[0].lead, 31);
  assert.deepEqual(values().slice(17), [5, time(20), 4, 5, 6, 7]);
  rows[0].evidence.ready.worker = undefined;
  assert.throws(values);
});

test('an idle API feed conserves reads and new evidence triggers immediate discovery', async () => {
  const state = { samples: [], rows: [], runs: [] };
  const paths = [];
  const read = {
    api: async (path) => {
      paths.push(path);
      return { workflow_runs: [] };
    },
  };
  await discover(state, read, 0);
  await discover(state, read, 180000);
  assert.equal(paths.length, 3);
  recordSample(state, apiSample(...objects()));
  await discover(state, read, 180001);
  assert.equal(paths.length, 5);
  assert.match(paths.at(-1), /publish-cloud/);
});
