import test from 'node:test';
import assert from 'node:assert/strict';
import { resume } from './release-gate.mjs';

const digest = 'sha256:' + '1'.repeat(64);
const pin = { revision: 'a'.repeat(40), digest };
const candidate = { revision: 'b'.repeat(40), digest: 'sha256:' + '2'.repeat(64), api: pin };
function example() {
  const template = { spec: { containers: [{ image: 'registry/api@' + digest }] } };
  const pods = ['api', 'migrate'].map((role) => ({
    kind: 'Pod',
    metadata: { name: 'careflow-' + role + '-sample' },
    status: {
      phase: role === 'api' ? 'Running' : 'Succeeded',
      containerStatuses: [{ imageID: 'registry/api@' + digest, ready: role === 'api' }],
    },
  }));
  return {
    portal: 'patient',
    candidate,
    pending: candidate,
    pin,
    definition: { application: 'careflow', deployments: ['api'], migration: 'migrate' },
    applications: [
      {
        metadata: { name: 'careflow' },
        status: {
          sync: { revision: pin.revision, status: 'Synced' },
          health: { status: 'Healthy' },
          operationState: { phase: 'Succeeded', syncResult: { revision: pin.revision } },
        },
      },
    ],
    objects: [
      {
        kind: 'Deployment',
        metadata: { name: 'careflow-api', generation: 1 },
        spec: { replicas: 1, template },
        status: {
          readyReplicas: 1,
          updatedReplicas: 1,
          availableReplicas: 1,
          observedGeneration: 1,
        },
      },
      {
        kind: 'Job',
        metadata: { name: 'careflow-migrate' },
        spec: { template },
        status: { succeeded: 1, conditions: [{ type: 'Complete', status: 'True' }] },
      },
      ...pods,
    ],
    document: { paths: { '/new': { get: { operationId: 'new' } } } },
    required: ['GET /new'],
    freight: 'one',
    promotion: { spec: { stage: 'patient', freight: 'one' }, status: { phase: 'Succeeded' } },
  };
}

test('recheck the actual deployment and compatibility even after Kargo reports success', () => {
  assert.equal(resume(example()), 'promote');
  for (const fault of [
    (s) => (s.objects[1].status.conditions = []),
    (s) =>
      (s.objects[2].status.containerStatuses[0].imageID = 'registry/api@' + candidate.digest),
    (s) => s.objects.pop(),
    (s) => (s.applications[0].status.sync.revision = candidate.revision),
    (s) => (s.applications[0].status.health.status = 'Progressing'),
    (s) => (s.applications[0].status.operationState.phase = 'Error'),
    (s) => (s.applications[0].status.operationState.syncResult.revision = candidate.revision),
    (s) => (s.applications[0].status.operationState.syncResult = undefined),
    (s) => (s.promotion.status.phase = 'Failed'),
    (s) => (s.promotion = undefined),
    (s) => (s.promotion.spec.stage = 'support'),
    (s) => (s.promotion.spec.freight = 'old'),
    (s) => (s.pin = { ...pin, revision: candidate.revision }),
  ]) {
    const state = example();
    fault(state);
    assert.equal(resume(state), 'wait');
  }
  assert.throws(() => resume({ ...example(), document: { paths: {} } }), /patient needs GET/);
});
test('a retry cannot replace a newer pending digest or reapply the active image', () => {
  assert.equal(resume({ ...example(), active: candidate }), 'already active');
  for (const pending of [
    null,
    { ...candidate, digest },
    { ...candidate, revision: pin.revision },
    { ...candidate, api: { ...pin, digest: candidate.digest } },
  ]) {
    assert.equal(resume({ ...example(), pending }), 'superseded');
  }
});
