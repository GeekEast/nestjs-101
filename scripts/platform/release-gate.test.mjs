import test from 'node:test';
import assert from 'node:assert/strict';
import { latest, observe, reconcile, live } from './release-observer.mjs';
import { usesObserver } from './dev-promotion.mjs';
import { peerOnly } from './release-hosted.mjs';
import { resume } from './release-gate.mjs';
import { preparePromotion, reportReadiness, publishWhenReady } from './release-feedback.mjs';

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

test('the hosted observer rejects a wrong branch and stale Freight before reading Git', () => {
  const now = 1800000000000;
  const origin = { kind: 'Warehouse', name: 'patient' };
  const id = 'a'.repeat(40);
  const commit = {
    repoURL: 'https://github.com/GeekEast/nestjs-101.git',
    branch: 'dev-candidates/patient',
    id,
  };
  const metadata = { name: 'new', creationTimestamp: new Date(now).toISOString() };
  const freight = { origin, metadata, commits: [commit] };
  assert.deepEqual(latest([freight], 'patient', now), { source: id, freight: 'new' });
  assert.equal(latest([freight], 'support', now), undefined);
  assert.equal(latest([freight], 'patient', now + 900000), undefined);
  for (const change of [
    { branch: 'main' },
    { id: 'HEAD' },
    { repoURL: 'https://example.invalid' },
  ])
    assert.throws(() =>
      latest([{ ...freight, commits: [{ ...commit, ...change }] }], 'patient', now),
    );
});

test('only explicit pilot and manual modes opt portals out of automatic readiness', () => {
  for (const portal of ['patient', 'clinician', 'support']) {
    assert.equal(usesObserver(portal, 'patient'), portal === 'patient');
    assert.equal(usesObserver(portal, 'manual'), false);
    assert.equal(usesObserver(portal, 'all'), true);
    assert.throws(() => usesObserver(portal, 'unexpected'));
  }
  assert.equal(usesObserver('api', 'all'), false);
  const read = (...args) =>
    args.at(-1) === 'infra/environments/dev/release.json' ? 'changed' : '';
  assert.throws(
    () => peerOnly('patient', pin.revision, candidate.revision, read),
    /API changed/,
  );
});

test('hosted evidence survives restarts, then a failed read withdraws it', async () => {
  const { request, snapshot } = exercise('clinician');
  request.dev = true;
  let Parameter;
  const clock = () => 1800000000000;
  const ports = {
    getSlot: async () => ({ Parameter }),
    putSlot: async (input) => {
      assert.equal(input.Name, '/careflow/dev/release/readiness/clinician');
      Parameter = {
        ...input,
        Version: (Parameter?.Version ?? 0) + 1,
        LastModifiedDate: clock() / 1000,
      };
    },
    inspect: async () => snapshot,
  };
  await observe(ports, { request }, clock);
  const check = preparePromotion(
    () => ({ Parameter }),
    () => request,
    clock,
  );
  assert.ok(check);
  await observe(ports, { request }, () => clock() + 1000);
  check();
  assert.equal(Parameter.Version, 1);
  await assert.rejects(
    observe(
      {
        ...ports,
        inspect: async () => {
          throw Error('unavailable');
        },
      },
      { request },
      clock,
    ),
  );
  assert.equal(Parameter.Version, 2);
  assert.equal(JSON.parse(Parameter.Value).ready, false);
  assert.throws(check);
});

function exercise(portal = 'patient') {
  const snapshot = example();
  snapshot.promotion.spec.stage = portal;
  snapshot.promotion.status.message = 'provider detail';
  const attempt = '00000000-0000-4000-8000-000000000001';
  const request = {
    portal,
    source: 'c'.repeat(40),
    base: 'd'.repeat(40),
    candidate: { ...candidate, attempt },
  };
  snapshot.pending = request.candidate;
  let now = 1800000000000;
  const clock = () => now;
  const ssm = {};
  function put({ Name, Type, Value, Overwrite }) {
    assert.equal(Overwrite, true);
    assert.equal(Name, '/careflow/release-lab/readiness/' + portal);
    assert.ok(!Value.includes('provider detail'));
    ssm.Parameter = {
      Name,
      Type,
      Value,
      Version: (ssm.Parameter?.Version ?? 0) + 1,
      LastModifiedDate: now / 1000,
    };
  }
  const report = (inspect = () => snapshot) =>
    reportReadiness({ get: () => ssm, put }, request, inspect, clock);
  const prepare = (get = () => ssm) => preparePromotion(get, () => request, clock);
  return {
    report,
    put,
    prepare,
    ssm,
    request,
    snapshot,
    advance: (ms) => {
      now += ms;
    },
  };
}

test('each portal needs its own current evidence and loses eligibility on a failed inspection', () => {
  for (const portal of ['patient', 'support', 'clinician']) {
    const f = exercise(portal);
    assert.equal(f.prepare(), undefined);
    f.report();
    const before = f.prepare();
    before();
    f.snapshot.objects.pop();
    f.report();
    assert.equal(f.prepare(), undefined);
    assert.throws(before, /evidence changed/);
    assert.throws(
      () =>
        f.report(() => {
          throw Error('Unavailable');
        }),
      /Unavailable/,
    );
    assert.equal(f.prepare(), undefined);
    assert.equal(f.ssm.Parameter.Version, 2);
  }
});

test('a replacement, replay or stale Git snapshot cannot authorize a queued write', () => {
  for (const change of [
    (r) => (r.portal = 'support'),
    (r) => (r.base = 'e'.repeat(40)),
    (r) => (r.source = 'f'.repeat(40)),
    (r) => (r.candidate.attempt = '00000000-0000-4000-8000-000000000002'),
    (r) => (r.candidate.revision = pin.revision),
    (r) => (r.candidate.digest = digest),
    (r) => (r.candidate.api = { ...pin, digest: candidate.digest }),
    (r) => (r.candidate.api = { ...pin, revision: candidate.revision }),
  ]) {
    const f = exercise();
    f.report();
    const before = f.prepare();
    change(f.request);
    assert.throws(before, /evidence changed/);
    assert.equal(f.prepare(), undefined);
  }
  const f = exercise();
  f.report();
  const before = f.prepare();
  f.ssm.Parameter.Version++;
  assert.throws(before, /evidence changed/);
  f.prepare()();
});

test('expiry is measured from inspection, even across a delayed write or a replay', () => {
  const f = exercise();
  f.report(() => {
    f.advance(250000);
    return f.snapshot;
  });
  const before = f.prepare();
  f.advance(49999);
  before();
  f.advance(1);
  f.ssm.Parameter.LastModifiedDate += 50;
  assert.equal(f.prepare(), undefined);
  assert.throws(before, /expired/);
  f.request.candidate.attempt = '00000000-0000-4000-8000-000000000002';
  f.report();
  f.advance(-1);
  assert.equal(f.prepare(), undefined);
});

test('reject corrupt slots, failed transport and invalid targets without consulting a fallback', () => {
  for (const fault of [
    { Name: '/other' },
    { Type: 'SecureString' },
    { Version: 0 },
    { Version: 1.5 },
    { Value: '{}' },
    { Value: '{' },
    { Value: 'a'.repeat(4097) },
    { LastModifiedDate: undefined },
    { LastModifiedDate: 1800000006 },
    { LastModifiedDate: 1799999994 },
  ]) {
    const f = exercise();
    f.report();
    Object.assign(f.ssm.Parameter, fault);
    assert.equal(f.prepare(), undefined);
  }
  const f = exercise();
  f.report();
  let reads = 0;
  const before = f.prepare(() => {
    if (++reads > 1) throw Error('Timeout');
    return f.ssm;
  });
  assert.throws(before, /Timeout/);
  f.request.portal = '../patient';
  assert.throws(() => f.prepare(), /Unknown release target/);
  assert.throws(() => f.report(), /Unknown release target/);
});

test('a restarted observer preserves the original timestamp and version, even after expiry', () => {
  const f = exercise();
  f.report();
  const before = f.prepare();
  const first = globalThis.structuredClone(f.ssm);
  f.advance(120000);
  f.report();
  before();
  f.advance(180000);
  f.report();
  assert.deepEqual(f.ssm, first);
  assert.throws(before, /expired/);
  f.request.candidate.attempt = '00000000-0000-4000-8000-000000000002';
  f.report();
  f.prepare()();
  assert.equal(f.ssm.Parameter.Version, 2);
});

function scheduler(f) {
  let time = 0;
  const events = [];
  return {
    events,
    options: {
      current: () => f.request,
      get: () => f.ssm,
      git: () => '',
      clock: () => 1800000000000 + time,
      sleep(ms) {
        events.push('wait');
        time += ms;
        f.advance(ms);
      },
      async enqueue(locked) {
        events.push('lock');
        try {
          return await locked(() => events.push('write'));
        } finally {
          events.push('unlock');
        }
      },
    },
  };
}

test('a burst of three portals needs a fresh observation per winning peer outside the lock', async () => {
  for (const [i, portal] of ['patient', 'clinician', 'support'].entries()) {
    const f = exercise(portal);
    f.report();
    const { events, options } = scheduler(f);
    let peers = 0;
    const result = await publishWhenReady({
      ...options,
      enqueue(locked) {
        if (peers < i) f.request.base = ['e', 'f'][peers++].repeat(40);
        return options.enqueue(locked);
      },
      sleep(ms) {
        assert.equal(events.at(-1), 'unlock');
        options.sleep(ms);
        f.report();
      },
    });
    assert.equal(result, 'published');
    assert.equal(f.ssm.Parameter.Version, i + 1);
    assert.equal(events.filter((e) => e === 'write').length, 1);
    assert.equal(events.filter((e) => e === 'lock').length, i + 1);
  }
});

test('no readiness holds for ten minutes without entering the lock, a fresh dispatch recovers', async () => {
  const f = exercise();
  const { events, options } = scheduler(f);
  assert.equal(await publishWhenReady(options), 'held');
  assert.deepEqual(events, Array(40).fill('wait'));
  f.report();
  assert.equal(await publishWhenReady(options), 'published');
});

test('changed API or attempt, dirty history, repeated contention and a late denial never write', async () => {
  for (const fault of ['api', 'attempt', 'history', 'busy', 'deny', 'slow']) {
    const f = exercise();
    f.report();
    const { events, options } = scheduler(f);
    let n = 0;
    const run = publishWhenReady({
      ...options,
      git: (...args) => (fault === 'history' && args[0] === 'log' ? 'reverted' : ''),
      sleep(ms) {
        options.sleep(ms);
        f.report();
      },
      enqueue(locked) {
        if (fault === 'slow') options.sleep(601000);
        else if (fault === 'deny') {
          f.snapshot.objects.pop();
          f.report();
        } else {
          f.request.base = String(++n).repeat(40);
          if (fault === 'api') f.request.candidate.api = { ...pin, revision: 'f'.repeat(40) };
          if (fault === 'attempt')
            f.request.candidate.attempt = '00000000-0000-4000-8000-000000000002';
        }
        return options.enqueue(locked);
      },
    });
    if (['busy', 'slow'].includes(fault)) assert.equal(await run, 'held');
    else await assert.rejects(run, /Stale build|superseded|evidence changed/);
    assert.ok(!events.includes('write'));
    assert.ok(n <= 3);
  }
});

test('an ambiguous Put can be retried after replacement without refreshing the slot', () => {
  const f = exercise();
  const clock = () => 1800000000000;
  const get = () => f.ssm;
  assert.throws(
    () =>
      reportReadiness(
        {
          get,
          put(entry) {
            f.put(entry);
            throw Error('reply lost');
          },
        },
        f.request,
        () => f.snapshot,
        clock,
      ),
    /reply lost/,
  );
  const accepted = f.prepare();
  f.advance(3000);
  f.report();
  assert.equal(f.ssm.Parameter.Version, 1);
  accepted();
  const outage = {
    get() {
      throw Error('read unavailable');
    },
    put: f.put,
  };
  assert.throws(
    () => reportReadiness(outage, f.request, () => f.snapshot, clock),
    /read unavailable/,
  );
  assert.equal(f.ssm.Parameter.Version, 1);
  f.snapshot.objects.pop();
  reportReadiness(outage, f.request, () => f.snapshot, clock);
  assert.equal(f.ssm.Parameter.Version, 2);
  assert.throws(accepted, /evidence changed/);
});

test('only a missing disabled projection can be omitted from the live checks', async () => {
  const read = (mode, status) => async (path) => {
    if (path.endsWith('/applications/careflow'))
      return { spec: { source: { helm: { valuesObject: { devAuthorization: mode } } } } };
    if (path.endsWith('careflow-projection')) throw Object.assign(Error('denied'), { status });
    return { items: [] };
  };
  assert.equal((await live('patient', 'one', read('disabled', 404))).objects.length, 4);
  for (const [mode, status] of [
    ['project', 404],
    ['enforce', 404],
    ['disabled', 403],
    ['disabled', 500],
  ]) {
    await assert.rejects(live('patient', 'one', read(mode, status)), /denied/);
  }
});

test('losing discovery withdraws a cached decision even when the runtime cannot be read', async () => {
  const { request, snapshot } = exercise();
  request.dev = true;
  let slot;
  const ports = {
    getSlot: async () => slot,
    putSlot: async (input) => {
      slot = { Parameter: input };
    },
    inspect: async () => snapshot,
  };
  const data = { request };
  await observe(ports, data);
  assert.equal(JSON.parse(slot.Parameter.Value).ready, true);
  const cache = new Map([['patient', data]]);
  await assert.rejects(
    reconcile('patient', Promise.reject(Error('unavailable')), cache, ports),
    /unavailable/,
  );
  assert.equal(JSON.parse(slot.Parameter.Value).ready, false);
  assert.equal(cache.size, 0);
});
