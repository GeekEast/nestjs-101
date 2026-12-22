import assert from 'node:assert/strict';
import test from 'node:test';
import { createApiClient } from '../dist/index.js';

test('booking stays on the serving origin and a conflict is returned without retry', async (t) => {
  const origin = 'https://clinic.invalid';
  // Resolve relative browser requests in Node. Block all real network traffic.
  const RequestBase = globalThis.Request;
  t.mock.method(
    globalThis,
    'Request',
    class extends RequestBase {
      constructor(input, options) {
        super(typeof input === 'string' ? new URL(input, origin) : input, options);
      }
    },
  );
  const body = { patientId: 'synthetic-patient', slotId: 'synthetic-slot' };
  const transport = t.mock.method(globalThis, 'fetch', async (request) => {
    assert.equal(request.url, origin + '/api/appointments');
    assert.equal(request.method, 'POST');
    assert.equal(request.cache, 'no-store');
    assert.equal(request.credentials, 'same-origin');
    assert.equal(request.headers.get('x-clinic'), 'north');
    assert.equal(request.headers.has('authorization'), false);
    assert.deepEqual(await request.json(), body);
    return Response.json({ message: 'Slot taken' }, { status: 409 });
  });
  const result = await createApiClient().POST('/appointments', {
    body,
    params: { header: { 'x-clinic': 'north' } },
  });
  assert.equal(result.response.status, 409);
  assert.equal(transport.mock.callCount(), 1);
});
