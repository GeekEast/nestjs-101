import assert from 'node:assert/strict';
import { portals } from '../ci/components.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { targets, validateBase } from './dev-promotion.mjs';
import { resume } from './release-gate.mjs';

// Only the disposable lab implements these GetParameter and PutParameter ports.
// A fixed slot per portal bounds storage. SSM never owns the release decision.
const lifetime = 5 * 60 * 1000;
const sha = /^[0-9a-f]{40}$/;
function slot(portal) {
  assert.ok(portals.includes(portal), 'Unknown release target');
  return '/careflow/release-lab/readiness/' + portal;
}

function pin({ revision, digest }) {
  assert.match(revision, sha);
  assert.match(digest, /^sha256:[0-9a-f]{64}$/);
  return { revision, digest };
}

// Project onto a closed schema. Never forward provider responses or Pod metadata.
function record({ portal, source, base, candidate }, observedAt, ready) {
  assert.match(source, sha);
  assert.match(base, sha);
  assert.match(candidate.attempt, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  return JSON.stringify({
    schema: 1,
    portal,
    source,
    base,
    attempt: candidate.attempt,
    image: pin(candidate),
    api: pin(candidate.api),
    observedAt,
    ready,
  });
}

// Timestamp the beginning of inspection so a slow write cannot renew old evidence.
export function reportReadiness({ get, put }, request, inspect, clock = Date.now) {
  const { portal, candidate } = request;
  const Name = slot(portal);
  const observedAt = clock();
  let ready = false;
  try {
    const snapshot = inspect();
    ready =
      snapshot.pending?.attempt === candidate.attempt &&
      resume({ ...snapshot, portal, candidate }) === 'promote';
  } finally {
    publishObservation({ get, put }, Name, request, observedAt, ready);
  }
}

function publishObservation({ get, put }, Name, request, observedAt, ready) {
  // Reconcile from the persisted slot, including on restart after a lost reply.
  // A heartbeat must neither invalidate queued readers nor extend evidence.
  let previous;
  try {
    previous = get({ Name })?.Parameter;
  } catch (error) {
    // A failed read must never prevent an attempted revocation.
    if (ready) throw error;
  }
  let time;
  if (previous?.Type === 'String' && previous.Name === Name) {
    try {
      time = JSON.parse(previous.Value)?.observedAt;
    } catch {
      // Replace malformed data only with the result of a new inspection.
    }
  }
  if (!Number.isSafeInteger(time) || previous.Value !== record(request, time, ready))
    put({ Name, Type: 'String', Overwrite: true, Value: record(request, observedAt, ready) });
}

// The publisher has only Git and a read port. Get the latest value each time,
// never a version selector that could bypass a newer negative observation.
export function preparePromotion(get, current, clock = Date.now) {
  function read() {
    const request = current();
    if (!request) return;
    const Name = slot(request.portal);
    const p = get({ Name })?.Parameter;
    if (
      p?.Name !== Name ||
      p.Type !== 'String' ||
      !Number.isSafeInteger(p.Version) ||
      p.Version < 1 ||
      typeof p.Value !== 'string' ||
      p.Value.length > 4096 ||
      !Number.isFinite(p.LastModifiedDate)
    )
      return;
    let observedAt;
    try {
      observedAt = JSON.parse(p.Value)?.observedAt;
    } catch {
      return;
    }
    const now = clock();
    const modified = p.LastModifiedDate * 1000;
    if (
      !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(observedAt) ||
      observedAt > now ||
      now - observedAt >= lifetime ||
      modified > now + 5000 ||
      modified < observedAt - 5000 ||
      p.Value !== record(request, observedAt, true)
    )
      return;
    return { version: p.Version, value: p.Value, name: Name };
  }
  const first = read();
  if (!first) return;
  return function beforeMerge() {
    const latest = read();
    assert.ok(
      latest &&
        latest.version === first.version &&
        latest.value === first.value &&
        latest.name === first.name,
      'Release evidence changed or expired. Recheck before promotion.',
    );
  };
}

// current resolves trusted Git data and rechecks both pins and the contract.
// enqueue owns the shared lock only for locked(write). No polling while locked.
// The writer also calls beforeMerge before each retry, as in mergePromotion.
export async function publishWhenReady({
  get,
  current,
  git,
  enqueue,
  clock = Date.now,
  sleep = delay,
}) {
  const deadline = clock() + 600000;
  const initial = globalThis.structuredClone(current());
  if (!initial) return 'held';
  const identity = record(initial, 0, false);
  let parent = initial.base;
  let changes = 0;
  const read = () => {
    const request = current();
    assert.ok(
      request && record({ ...request, base: initial.base }, 0, false) === identity,
      'Candidate superseded',
    );
    return request;
  };
  while (clock() < deadline) {
    const { base } = read();
    if (base !== parent) {
      if (++changes > 2) return 'held';
      validateBase(initial.portal, parent, base, git);
      // A rollout and rollback of the API can restore the same digest.
      assert.ok(
        !git(
          'log',
          '--first-parent',
          '-1',
          '--format=%H',
          parent + '..' + base,
          '--',
          targets.api.file,
        ),
        'API changed during admission',
      );
      parent = base;
    }
    const beforeMerge = preparePromotion(
      get,
      () => {
        const request = read();
        return request.base === base ? request : undefined;
      },
      clock,
    );
    if (!beforeMerge) {
      await sleep(Math.min(15000, Math.max(0, deadline - clock())));
      continue;
    }
    const result = await enqueue(async (write) => {
      if (clock() >= deadline) return 'held';
      if (read().base !== base) return 'retry';
      beforeMerge();
      await write(beforeMerge);
      return 'published';
    });
    if (result !== 'retry') return result;
  }
  return 'held';
}
