import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { architecture, pins, report, safeLogs, summarize } from './dev-state.mjs';
import { apiConfirmation } from './dev-compatibility.mjs';
import { diagnose } from './developer.mjs';

const { releases } = architecture();
const expected = {
  main: '0'.repeat(40),
  release: {
    api: { revision: 'a'.repeat(40), digest: 'sha256:' + '1'.repeat(64) },
    patient: { revision: 'b'.repeat(40), digest: 'sha256:' + '2'.repeat(64) },
    clinician: { revision: 'c'.repeat(40), digest: 'sha256:' + '3'.repeat(64) },
    support: { revision: 'd'.repeat(40), digest: 'sha256:' + '4'.repeat(64) },
  },
};
function fixture() {
  const applications = [],
    objects = [];
  for (const [key, r] of Object.entries(releases)) {
    const { digest, revision } = expected.release[key];
    applications.push({
      metadata: { name: r.application },
      status: {
        sync: { revision, status: 'Synced' },
        health: { status: 'Healthy' },
        operationState: { phase: 'Succeeded' },
      },
    });
    for (const role of [...r.deployments, ...(r.migration ? [r.migration] : [])]) {
      const job = role === r.migration;
      const name = 'careflow-' + role;
      objects.push({
        kind: job ? 'Job' : 'Deployment',
        metadata: { name, generation: 2 },
        spec: {
          replicas: 1,
          template: { spec: { containers: [{ image: 'example.invalid/demo@' + digest }] } },
        },
        status: job
          ? { succeeded: 1, conditions: [{ type: 'Complete', status: 'True' }] }
          : {
              readyReplicas: 1,
              updatedReplicas: 1,
              availableReplicas: 1,
              observedGeneration: 2,
            },
      });
      objects.push({
        kind: 'Pod',
        metadata: { name: name + '-test' },
        status: {
          phase: job ? 'Succeeded' : 'Running',
          containerStatuses: [
            { ready: !job, restartCount: 1, imageID: 'example.invalid/demo@' + digest },
          ],
        },
      });
      if (key !== 'api') {
        const rollout = objects.at(-2),
          pod = objects.at(-1);
        rollout.kind = 'Rollout';
        Object.assign(rollout.status, {
          phase: 'Healthy',
          stableRS: 'aaa',
          currentPodHash: 'aaa',
          observedGeneration: '2',
        });
        rollout.spec.strategy = { blueGreen: { activeService: name } };
        pod.metadata.annotations = { 'careflow.io/revision': revision };
        rollout.spec.template.metadata = { annotations: { ...pod.metadata.annotations } };
        const selector = { app: name + '-bg', 'rollouts-pod-template-hash': 'aaa' };
        pod.metadata.labels = { ...selector };
        objects.push({ kind: 'Service', metadata: { name }, spec: { selector } });
      }
    }
  }
  return { objects, applications };
}

test('Catalog identifies independently promoted charts and every process sharing their digest', () => {
  assert.deepEqual(releases, {
    api: {
      application: 'careflow',
      deployments: ['api', 'relay', 'worker'],
      migration: 'migrate',
    },
    patient: { application: 'careflow-patient', deployments: ['patient'] },
    clinician: { application: 'careflow-clinician', deployments: ['clinician'] },
    support: { application: 'careflow-support', deployments: ['support'] },
  });
  const { objects, applications } = fixture();
  const data = summarize(releases, objects, applications, expected);
  assert.ok(data.ok);
  assert.equal(data.components[0].workloads[1].restarts, 1);
  assert.doesNotMatch(JSON.stringify(data), /example.invalid/);
});

test('Release fails closed on revision drift, stale pods, incomplete rollouts and failed hooks', () => {
  for (const change of [
    ({ applications: a }) => (a[0].status.sync.revision = 'e'.repeat(40)),
    ({ applications: a }) => a.pop(),
    ({ applications: a }) => (a[0].status.health.status = 'Progressing'),
    ({ objects: o }) => (o[0].status.observedGeneration = 1),
    ({ objects: o }) =>
      (o[1].status.containerStatuses[0].imageID = expected.release.patient.digest),
    ({ objects: o }) => (o.find((v) => v.kind === 'Job').status.succeeded = 0),
    ({ objects: o }) => o.pop(),
  ]) {
    const data = fixture();
    change(data);
    assert.equal(summarize(releases, data.objects, data.applications, expected).ok, false);
  }
});

test('confirm only a healthy, pinned API, independently of the other portals', () => {
  const { objects, applications } = fixture();
  const state = (pins) => summarize(releases, objects, applications, pins);
  const timestamp = Date.now();
  applications[1].status.health.status = 'Progressing';
  assert.equal(apiConfirmation(state()), undefined);
  assert.equal(
    apiConfirmation(state(expected), timestamp),
    [expected.main, expected.release.api.revision, expected.release.api.digest, timestamp].join(
      '/',
    ),
  );
  applications[0].status.health.status = 'Degraded';
  assert.equal(apiConfirmation(state(expected)), undefined);
  applications[0].status.health.status = 'Healthy';
  objects[1].status.containerStatuses[0].imageID = expected.release.patient.digest;
  assert.equal(apiConfirmation(state(expected)), undefined);
});

test('GitHub release records are read at one immutable main snapshot', async () => {
  const seen = [];
  const result = await pins(async (tool, args) => {
    assert.equal(tool, 'gh');
    const path = args.at(-1);
    if (path.endsWith('commits/main')) return JSON.stringify({ sha: expected.main });
    seen.push(path);
    const record =
      expected.release[path.match(/\/(patient|clinician|support)-release/)?.[1] ?? 'api'];
    return JSON.stringify({ content: Buffer.from(JSON.stringify(record)).toString('base64') });
  });
  assert.deepEqual(result, expected);
  assert.equal(seen.length, 4);
  assert.ok(seen.every((path) => path.endsWith('?ref=' + expected.main)));
  await assert.rejects(pins(async () => JSON.stringify({ sha: 'main' })));
});

test('Offline catalog and wrong contexts never touch a cluster', async () => {
  let called = false;
  const call = () => {
    called = true;
    throw Error();
  };
  const catalog = await report('catalog', undefined, call);
  assert.deepEqual(Object.keys(catalog.releases), ['api', 'patient', 'clinician', 'support']);
  await assert.rejects(report('status', undefined, call, 'production'));
  await assert.rejects(
    report(
      'logs',
      '../secret',
      call,
      'arn:aws:eks:ap-southeast-2:123456789012:cluster/careflow-sandbox',
    ),
  );
  assert.equal(called, false);
});

test('Logs retain only approved structured operations and never echo raw paths or bodies', () => {
  const t = '2026-01-02T10:00:00.100Z';
  const rows = [
    t + ' bad-secret',
    t +
      ' ' +
      JSON.stringify({
        component: 'api',
        operation: '/patients/secret',
        status: 403,
        body: 'secret',
      }),
    t +
      ' ' +
      JSON.stringify({
        component: 'api',
        operation: '/appointments/:id',
        status: 200,
        seconds: 0.5,
        token: 'secret',
      }),
  ].join('\n');
  const data = safeLogs(rows, 'api', ['/appointments/{id}']);
  assert.equal(data.length, 2);
  assert.equal(data[1].ms, 500);
  assert.equal(data[1].operation, '/appointments/:id');
  assert.doesNotMatch(JSON.stringify(data), /secret/);
  assert.deepEqual(safeLogs(rows, 'worker', []), []);
});

test('a portal must be healthy and its stable revision must actually serve the active Service', () => {
  const { objects, applications } = fixture();
  const name = 'careflow-patient';
  const rollout = objects.find((o) => o.metadata.name === name);
  const pod = objects.find((o) => o.metadata.name === name + '-test');
  const key = 'rollouts-pod-template-hash';
  const selector = objects.find((o) => o.kind === 'Service' && o.metadata.name === name).spec
    .selector;
  const result = () => summarize(releases, objects, applications, expected).ok;
  objects.push({
    kind: 'Pod',
    metadata: { name: name + '-draining', labels: { ...selector, [key]: 'bbb' } },
  });
  assert.ok(result());
  for (const [obj, prop, value] of [
    [rollout.status, 'phase', 'Degraded'],
    [rollout.status, 'currentPodHash', 'bbb'],
    [selector, key, 'bbb'],
    [selector, key, undefined],
    [pod.metadata.annotations, 'careflow.io/revision', expected.main],
    [pod.metadata.labels, key, 'bbb'],
  ]) {
    const before = obj[prop];
    obj[prop] = value;
    assert.equal(result(), false);
    obj[prop] = before;
  }
  objects.push({ ...rollout, kind: 'Deployment' });
  assert.equal(result(), false);
  objects.splice(objects.indexOf(rollout), 1);
  assert.equal(result(), false);
});

test('Dev doctor distinguishes the active Rollout from a ready candidate or unrelated Service', async () => {
  const { objects } = fixture();
  const report = { tailscale: true, missing: [], context: 'dev', links: [] };
  const call = async (tool, args) => {
    assert.equal(tool, 'kubectl');
    assert.ok(args.includes('deployments,rollouts.argoproj.io,services,pods'));
    return JSON.stringify({
      items: [{ kind: 'Service', metadata: { name: 'careflow-api' }, spec: {} }, ...objects],
    });
  };
  const check = async () =>
    Object.fromEntries((await diagnose(report, 'dev', call)).map((c) => [c.name, c.ok]));
  const healthy = await check();
  for (const role of ['api', 'patient', 'clinician', 'support'])
    assert.ok(healthy['careflow-' + role]);
  objects.find(
    (o) => o.kind === 'Service' && o.metadata.name === 'careflow-support',
  ).spec.selector['rollouts-pod-template-hash'] = 'bad';
  const result = await check();
  assert.equal(result['careflow-support'], false);
  assert.ok(result['careflow-patient']);
});
