import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { lookup } from './publish.mjs';
import { inspect } from './residue.mjs';
const account = '123456789012',
  region = 'ap-southeast-2',
  sha = 'a'.repeat(40),
  digest = 'sha256:' + 'b'.repeat(64);
const repository = account + '.dkr.ecr.' + region + '.amazonaws.com/careflow-sandbox';
const queue =
  'https://sqs.' + region + '.amazonaws.com/' + account + '/careflow-sandbox-activity';
test('publish reuses an existing immutable tag, builds only on a definite miss and fails closed', () => {
  const read = (result) => lookup(repository, region, sha, () => result);
  assert.equal(read({ status: 0, stdout: digest }), digest);
  assert.equal(read({ status: 1, stderr: '(ImageNotFoundException)' }), null);
  assert.throws(() => read({ status: 1, stderr: 'AccessDenied' }));
  assert.throws(() => read({ status: 0, stdout: 'None' }));
  assert.throws(() => lookup(repository, 'us-east-1', sha, () => assert.fail()));
});
test('release rejects mutable revisions, bad digests and mixed accounts', () => {
  const render = (rev, image, url) =>
    spawnSync(process.execPath, ['scripts/platform/release.mjs', rev, image], {
      input: JSON.stringify({ repository, queue: url, region }),
      encoding: 'utf8',
    });
  const release = render(sha, digest, queue);
  assert.equal(release.status, 0);
  const values = parse(release.stdout).spec.source.helm.valuesObject;
  assert.equal(values.image, repository + '@' + digest);
  assert.equal(values.local, false);
  for (const result of [
    render('main', digest, queue),
    render(sha, 'latest', queue),
    render(sha, digest, queue.replace(account, '987654321012')),
  ])
    assert.notEqual(result.status, 0);
});
test('inventory checks identity before reading any infrastructure and counts leftover resources', () => {
  const vpc = 'vpc-12345678';
  let calls = 0;
  assert.throws(
    () =>
      inspect(account, vpc, () => {
        calls++;
        return { Account: 'other' };
      }),
    /Wrong account/,
  );
  assert.equal(calls, 1);
  const result = inspect(account, vpc, () => ({
    Account: account,
    clusters: [],
    DBInstances: [],
    repositories: [],
    Vpcs: [],
    NatGateways: [{ State: 'deleted' }, { State: 'available' }],
    VpcEndpoints: [{ State: 'available' }, { State: 'deleted' }],
    Reservations: [],
    Volumes: [],
    Addresses: [],
    NetworkInterfaces: [],
  }));
  assert.equal(result.gateways, 1);
  assert.equal(result.endpoints, 1);
  assert.equal(result.queues, 0);
});
test('the EKS workload pool keeps occupied nodes and uses the built-in default class', () => {
  const pool = parse(readFileSync('infra/eks/workloads.yaml', 'utf8'));
  assert.equal(pool.apiVersion, 'karpenter.sh/v1');
  assert.equal(pool.kind, 'NodePool');
  assert.equal(pool.metadata.name, 'careflow-workloads');
  const { disruption, template } = pool.spec;
  assert.equal(disruption.consolidationPolicy, 'WhenEmpty');
  assert.equal(disruption.consolidateAfter, '10m');
  assert.deepEqual(template.spec.nodeClassRef, {
    group: 'eks.amazonaws.com',
    kind: 'NodeClass',
    name: 'default',
  });
  for (const [key, value] of [
    ['kubernetes.io/arch', 'amd64'],
    ['karpenter.sh/capacity-type', 'on-demand'],
  ]) {
    assert.deepEqual(
      template.spec.requirements.find((r) => r.key === key),
      {
        key,
        operator: 'In',
        values: [value],
      },
    );
  }
});
test('every observability image is pinned and ports are loopback-only', () => {
  const { services } = parse(readFileSync('infra/observe/compose.yaml', 'utf8'));
  for (const service of Object.values(services)) {
    assert.match(service.image, /@sha256:[a-f0-9]{64}$/);
    assert.ok(service.ports.every((port) => port.startsWith('127.0.0.1:')));
  }
});
