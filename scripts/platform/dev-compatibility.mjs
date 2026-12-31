import assert from 'node:assert/strict';
import { portals } from '../ci/components.mjs';

export const requirementsFile = 'infra/web/required-api.json';
const schema = 'apps/api/openapi.json';

export function supports(document, operation) {
  const [, method, path] =
    /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE) (\/\S+)$/.exec(operation) ?? [];
  return Boolean(method && document.paths[path]?.[method.toLowerCase()]?.operationId);
}

export function checkOperations(portal, required, document) {
  assert.ok(Array.isArray(required), 'Missing API requirements for ' + portal);
  for (const operation of required) {
    assert.ok(
      supports(document, operation),
      portal + ' needs ' + operation + ' in the pinned API',
    );
  }
}

// No cluster credentials in Actions. A trusted operator runs dev:release on the private
// network. Bind their confirmation to this dispatch and the API still pinned at proposal.
export function apiConfirmation(state, now = Date.now()) {
  const api = state.components.find((c) => c.key === 'api');
  if (!api?.ok || !api.parity || !api.target) return;
  return [state.main, api.target.revision, api.target.digest, now].join('/');
}

export function checkConfirmation(confirmation, revision, api, now = Date.now()) {
  const [main, sha, digest, time, ...extra] = (confirmation ?? '').split('/');
  assert.ok(
    main === revision &&
      sha === api.revision &&
      digest === api.digest &&
      !extra.length &&
      /^\d{13}$/.test(time) &&
      Number(time) <= now &&
      now - Number(time) <= 30 * 60 * 1000,
    'New portal dependency. Wait for a healthy API, run pnpm dev:release --api-ready and dispatch Publish CareFlow Web with the confirmation.',
  );
}

function read(git, sha, file) {
  assert.match(sha, /^[0-9a-f]{40}$/);
  return JSON.parse(git('cat-file', 'blob', sha + ':' + file));
}

// The source report, contract diff and promotion must agree after a rollback.
export function pinnedRequirements(git, sha, portal) {
  assert.match(sha, /^[0-9a-f]{40}$/);
  if (git('ls-tree', sha, '--', requirementsFile)) {
    const operations = read(git, sha, requirementsFile)[portal];
    assert.ok(Array.isArray(operations), 'Missing API requirements for ' + portal);
    return operations;
  }
  // Releases predating the manifest already use the inbox operations in their own
  // contract. Only infer the legacy inbox, never grandfather a future dependency.
  const historical = read(git, sha, schema);
  const path = portal === 'support' ? '/support/continuity' : '/continuity';
  return ['GET ', 'POST ']
    .flatMap((verb) => [verb + path, verb + path + '/{id}'])
    .filter((operation) => supports(historical, operation));
}

export function addedRequirements({ target, revision, base, targets, git }) {
  assert.ok(portals.includes(target));
  const previous = read(git, base, targets[target].file);
  const existing = pinnedRequirements(git, previous.revision, target);
  return pinnedRequirements(git, revision, target).filter((op) => !existing.includes(op));
}

// Read data only from pinned Git objects. An API rollback must also satisfy all
// currently promoted readers. A portal can only depend on an already pinned operation.
export function checkCompatibility({
  target,
  revision,
  base,
  targets,
  git,
  publishing,
  confirmation,
}) {
  const pin = (name) => read(git, base, targets[name].file);
  const api = target === 'api' ? { revision } : pin('api');
  const document = read(git, api.revision, schema);
  const requirements = (sha, portal) => pinnedRequirements(git, sha, portal);
  if (target === 'api') {
    for (const portal of portals)
      checkOperations(portal, requirements(pin(portal).revision, portal), document);
    return;
  }
  checkOperations(target, requirements(revision, target), document);
  if (publishing && addedRequirements({ target, revision, base, targets, git }).length)
    checkConfirmation(confirmation, revision, api);
}
