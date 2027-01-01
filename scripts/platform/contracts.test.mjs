import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { releaseContracts, readerContract, validate } from '../contracts.mjs';
import { pinnedRequirements } from './dev-compatibility.mjs';

const contract = () => JSON.parse(readFileSync('apps/api/openapi.json', 'utf8'));

test('a pre-manifest rollback infers only the matching legacy inbox and rejects incomplete manifests', () => {
  const sha = 'a'.repeat(40);
  const paths = Object.fromEntries(
    ['/support/continuity', '/continuity', '/unrelated'].map((path) => [
      path,
      { get: { operationId: path } },
    ]),
  );
  const historical = (command) => (command === 'ls-tree' ? '' : JSON.stringify({ paths }));
  assert.deepEqual(pinnedRequirements(historical, sha, 'patient'), ['GET /continuity']);
  assert.deepEqual(pinnedRequirements(historical, sha, 'support'), ['GET /support/continuity']);
  assert.throws(
    () => pinnedRequirements(() => '{}', sha, 'clinician'),
    /Missing API requirements/,
  );
});

test('a pinned reader keeps referenced schemas and shared parameters, not sibling writes', async () => {
  const original = contract();
  const subset = readerContract('patient', ['GET /appointments'], original);
  assert.deepEqual(Object.keys(subset.paths), ['/appointments']);
  assert.equal(subset.paths['/appointments'].post, undefined);
  assert.ok(original.paths['/appointments'].post);
  assert.equal(await validate(subset), 1);
  original.paths['/appointments'].parameters = [];
  assert.deepEqual(
    readerContract('patient', ['GET /appointments'], original).paths['/appointments']
      .parameters,
    [],
  );
  assert.throws(() => readerContract('patient', ['POST /missing'], original), /needs POST/);
});

test('Cloud contract identifies authenticated booking, public login and numeric pagination', async () => {
  const spec = contract();
  await validate(spec);
  assert.deepEqual(spec.paths['/auth/token'].post.security, []);
  assert.ok(spec.security.some((s) => s.bearer));
  const booking = spec.paths['/appointments'];
  assert.equal(
    booking.post.responses[201].content['application/json'].schema.$ref,
    '#/components/schemas/AppointmentView',
  );
  assert.deepEqual(booking.get.parameters.find((p) => p.name === 'limit').schema, {
    type: 'integer',
    default: 20,
    minimum: 1,
    maximum: 100,
  });
});
test('Invalid schema, external reference and duplicate operation identifier are rejected', async () => {
  for (const mutate of [
    (spec) => (spec.components.schemas.BookInput.type = 'missing'),
    (spec) =>
      (spec.components.schemas.BookInput.properties.slotId = {
        $ref: 'https://example.invalid/test',
      }),
    (spec) =>
      (spec.paths['/appointments'].post.operationId =
        spec.paths['/appointments'].get.operationId),
  ]) {
    const spec = contract();
    mutate(spec);
    await assert.rejects(validate(spec));
  }
});

const base = '1'.repeat(40),
  head = '2'.repeat(40),
  old = '3'.repeat(40),
  next = '4'.repeat(40);
function releaseGit({ back = false, migration = false } = {}) {
  return (cmd, ...args) => {
    if (cmd === 'ls-tree') return 'manifest';
    if (cmd === 'merge-base') return back ? next : old;
    if (cmd === 'grep') return old + ':apps/api/src/db/schema.ts';
    if (cmd === 'diff') return migration ? 'apps/api/src/db/schema.ts' : '';
    assert.equal(cmd, 'cat-file');
    const [sha, path] = args[1].split(':');
    if (path.endsWith('release.json'))
      return JSON.stringify({ revision: sha === head ? next : old });
    if (path.endsWith('required-api.json'))
      return JSON.stringify(
        Object.fromEntries(
          ['patient', 'clinician', 'support'].map((key) => [key, ['GET /appointments']]),
        ),
      );
    const spec = contract();
    spec.info.version = sha;
    return JSON.stringify(spec);
  };
}
test('a portal checks only its new reader against the pinned provider, an API checks all current readers', async () => {
  const pairs = [];
  const collect = (a, b) => pairs.push([a, b].map((text) => JSON.parse(text).info.version));
  await releaseContracts('patient', base, head, releaseGit(), collect);
  await releaseContracts('api', base, head, releaseGit(), collect);
  assert.deepEqual(pairs, [
    [next, old],
    [old, next],
    [old, next],
    [old, next],
  ]);
  await assert.rejects(
    releaseContracts('support', base, head, releaseGit(), () => {
      throw Error('payload narrowed');
    }),
    /payload narrowed/,
  );
});
test('rolling back through migration edits requires a forward repair', async () => {
  await releaseContracts('api', base, head, releaseGit({ back: true }), () => {});
  await assert.rejects(
    releaseContracts('api', base, head, releaseGit({ back: true, migration: true }), () => {}),
    /Repair forward/,
  );
});
