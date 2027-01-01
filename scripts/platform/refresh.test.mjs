import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parse, parseAllDocuments } from 'yaml';
import { deliver } from './refresh-consumer.mjs';

const valid = { Body: 'refresh-main-v1', ReceiptHandle: 'one' };
test('duplicates coalesce to a fixed main push and cannot supply deployment input', async () => {
  const removed = [];
  let calls = 0;
  const post = async (url, request) => {
    calls++;
    assert.deepEqual(removed, []);
    assert.equal(url, 'http://argocd-applicationset-controller.argocd.svc:7000/api/webhook');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers['x-github-event'], 'push');
    assert.deepEqual(JSON.parse(request.body), {
      ref: 'refs/heads/main',
      repository: {
        html_url: 'https://github.com/GeekEast/nestjs-101',
        default_branch: 'main',
      },
    });
    return { status: 200 };
  };
  const bad = { Body: '{"ref":"other","image":"other"}', ReceiptHandle: 'invalid' };
  await deliver(
    [valid, { ...valid, ReceiptHandle: 'two' }, bad],
    (id) => removed.push(id),
    post,
  );
  assert.deepEqual(removed, ['one', 'two', 'invalid']);
  await deliver([bad], () => {}, post);
  assert.equal(calls, 1);
});
test('a failed or redirected webhook leaves the message for retry', async () => {
  for (const post of [
    async () => ({ status: 503 }),
    async () => ({ status: 302 }),
    async () => {
      throw Error('timeout');
    },
  ]) {
    let count = 0;
    await assert.rejects(deliver([valid], () => count++, post));
    assert.equal(count, 0);
  }
});
test('only a successful promotion can assume the isolated main sender role', () => {
  const { propose, refresh } = parse(
    readFileSync('.github/workflows/release-attempt.yml', 'utf8'),
  ).jobs;
  assert.equal(refresh.needs, 'propose');
  assert.equal(
    refresh.if,
    "github.ref == 'refs/heads/main' && needs.propose.outputs.merged == 'true'",
  );
  assert.equal(propose.outputs.merged, '${{ steps.promote.outputs.merged }}');
  assert.equal(propose.steps.at(-1).id, 'promote');
  assert.deepEqual(refresh.permissions, { 'id-token': 'write' });
  assert.match(refresh.steps[0].with['role-to-assume'], /role\/careflow-dev-refresh-sender$/);
  assert.doesNotMatch(JSON.stringify(refresh), /checkout|kubectl|PROMOTION_PRIVATE_KEY/);
  assert.match(refresh.steps[1].run, /--message-body refresh-main-v1/);
});
test('refresh pod has no Kubernetes credentials, ingress or workload secrets', () => {
  const render = (input) =>
    execFileSync(process.execPath, ['scripts/platform/refresh-render.mjs'], {
      input,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  assert.throws(() => render('invalid'));
  const objects = parseAllDocuments(render('123456789012')).map((d) => d.toJS());
  assert.deepEqual(
    objects.map((o) => o.kind),
    ['Namespace', 'ServiceAccount', 'ConfigMap', 'NetworkPolicy', 'Deployment'],
  );
  assert.equal(objects[1].automountServiceAccountToken, false);
  assert.deepEqual(objects[3].spec.ingress, []);
  const pod = objects[4].spec.template.spec;
  assert.equal(pod.automountServiceAccountToken, false);
  assert.equal(pod.serviceAccountName, 'careflow-dev-refresh');
  const [c] = pod.containers;
  assert.match(c.image, /careflow-sandbox@sha256:[a-f0-9]{64}$/);
  assert.equal(c.securityContext.readOnlyRootFilesystem, true);
  assert.deepEqual(c.env, [
    {
      name: 'REFRESH_QUEUE',
      value: 'https://sqs.ap-southeast-2.amazonaws.com/123456789012/careflow-dev-refresh',
    },
  ]);
});
