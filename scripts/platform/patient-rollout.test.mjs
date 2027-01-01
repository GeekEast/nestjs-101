import assert from 'node:assert/strict';
import test from 'node:test';
import { access } from './rollout-controller.mjs';
import { analysisTemplate, probePortal } from './patient-rollout.mjs';

const page = () => new globalThis.Response('<script src="/assets/patient.js"></script>');

test('a refused first connection retries within the original probe deadline', async () => {
  const calls = [];
  await probePortal('candidate', async (url, { signal }) => {
    calls.push({ url, signal });
    if (calls.length === 1) throw Error('connect', { cause: { code: 'ECONNREFUSED' } });
    if (url.endsWith('/patient')) return page();
    return new globalThis.Response('script', {
      headers: { 'content-type': 'text/javascript' },
    });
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
      probePortal('candidate', async () => {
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

test('each portal proves the selected hash before reading HTML, assets and readiness', async () => {
  for (const portal of ['patient', 'clinician', 'support']) {
    const urls = [];
    const request = async (url) => {
      urls.push(new globalThis.URL(url).pathname);
      if (url.endsWith('/hash')) return new globalThis.Response('new');
      if (url.endsWith('/' + portal)) return page();
      return new globalThis.Response('ok', {
        headers: { 'content-type': 'application/javascript' },
      });
    };
    await assert.rejects(probePortal('candidate', request, portal, 'old'), /Wrong candidate/);
    await probePortal('candidate', request, portal, 'new');
    assert.deepEqual(urls, [
      '/assets/probe/hash',
      '/assets/probe/hash',
      '/' + portal,
      '/assets/patient.js',
      '/api/health/ready',
    ]);
  }
});

test('operator role patches only portal Services and cannot list application secrets', () => {
  const objects = access('careflow');
  const { rules } = objects.find((r) => r.kind === 'Role');
  assert.ok(objects.every((o) => o.metadata.namespace === 'careflow'));
  assert.deepEqual(
    rules.filter((r) => r.resources.includes('secrets')).map((r) => r.resourceNames),
    [['argo-rollouts-notification-secret']],
  );
  const patch = rules.filter(
    (r) => r.resources.includes('services') && r.verbs.includes('patch'),
  );
  assert.equal(patch.length, 1);
  assert.equal(patch[0].resourceNames.length, 9);
  for (const portal of ['patient', 'clinician', 'support']) {
    assert.ok(patch[0].resourceNames.includes('careflow-' + portal));
    const template = analysisTemplate(portal, 'probe-image');
    const job = template.spec.metrics[0].provider.job.spec;
    assert.equal(job.backoffLimit, 0);
    assert.equal(job.template.spec.automountServiceAccountToken, false);
    assert.deepEqual(job.template.spec.containers[0].command.slice(-3), [
      portal + '-candidate',
      portal,
      '{{args.candidate-hash}}',
    ]);
  }
});
