import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validate } from '../contracts.mjs';

const contract = () => JSON.parse(readFileSync('apps/api/openapi.json', 'utf8'));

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
