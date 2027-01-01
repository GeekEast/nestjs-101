import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readerContract, validate } from '../contracts.mjs';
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
