import assert from 'node:assert/strict';
import test from 'node:test';
import { probePatient } from './patient-rollout.mjs';

const page = () => new globalThis.Response('<script src="/assets/patient.js"></script>');

test('a refused first connection retries within the original probe deadline', async () => {
  const calls = [];
  await probePatient('candidate', async (url, { signal }) => {
    calls.push({ url, signal });
    if (calls.length === 1) throw Error('connect', { cause: { code: 'ECONNREFUSED' } });
    if (url.endsWith('/patient')) return page();
    return new globalThis.Response('', { headers: { 'content-type': 'text/javascript' } });
  });
  assert.equal(calls[0].signal, calls[1].signal);
  assert.deepEqual(
    calls.map((call) => call.url),
    ['/patient', '/patient', '/assets/patient.js', '/api/health/ready'].map(
      (path) => 'http://candidate:8080' + path,
    ),
  );
});

test('missing, failed and HTML bundles fail before the readiness call without retries', async () => {
  for (const status of [404, 500, 200]) {
    let reads = 0;
    await assert.rejects(
      probePatient('candidate', async () => {
        if (++reads === 1) return page();
        return new globalThis.Response('HTML', {
          status,
          headers: { 'content-type': 'text/html' },
        });
      }),
      status === 200 ? /Expected a script/ : new RegExp('Unexpected status ' + status),
    );
    assert.equal(reads, 2);
  }
});
