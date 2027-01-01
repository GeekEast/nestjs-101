import assert from 'node:assert/strict';
import { portals } from '../ci/components.mjs';
import { checkOperations } from './dev-compatibility.mjs';
import { summarize } from './release-runtime.mjs';

// A Kargo success is a wake-up, never evidence of a particular running image.
// The caller must compare-and-swap the same Git base when accepting the result.
export function resume({
  portal,
  candidate,
  pending,
  active,
  pin,
  objects,
  applications,
  document,
  required,
  promotion,
  freight,
  definition,
}) {
  assert.ok(portals.includes(portal));
  for (const target of [candidate, pin]) {
    assert.match(target.revision, /^[a-f0-9]{40}$/);
    assert.match(target.digest, /^sha256:[a-f0-9]{64}$/);
  }
  const matches = (other) =>
    other?.digest === candidate.digest && other.revision === candidate.revision;
  if (matches(active)) return 'already active';
  if (
    !matches(pending) ||
    candidate.api?.revision !== pending.api?.revision ||
    candidate.api?.digest !== pending.api?.digest
  )
    return 'superseded';
  if (candidate.api?.revision !== pin.revision || candidate.api?.digest !== pin.digest)
    return 'wait';
  if (
    !freight ||
    promotion?.spec?.stage !== portal ||
    promotion.spec.freight !== freight ||
    promotion.status?.phase !== 'Succeeded'
  )
    return 'wait';
  const operation = applications.find((app) => app.metadata.name === definition.application)
    ?.status?.operationState;
  if (operation?.syncResult?.revision !== pin.revision) return 'wait';
  const state = summarize({ api: definition }, objects, applications, {
    release: { api: pin },
  });
  if (!state.ok) return 'wait';
  checkOperations(portal, required, document);
  return 'promote';
}
