import assert from 'node:assert/strict';
import { portals } from '../ci/components.mjs';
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
export function reportReadiness(put, request, inspect, clock = Date.now) {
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
    // Supersede a previous success even when inspection itself fails.
    put({ Name, Type: 'String', Overwrite: true, Value: record(request, observedAt, ready) });
  }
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
