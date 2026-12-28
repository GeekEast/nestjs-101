import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { allowlist } from '../ci/components.mjs';
import { select } from '../ci/plan.mjs';

const read = (file) => readFileSync(file, 'utf8');
const workflow = (name) => parse(read('.github/workflows/' + name + '.yml'));
const { gate, bazel } = workflow('bazel').jobs;
const publish = workflow('publish-cloud').jobs.publish;

test(
  'Bazel gate accepts only intentional skips and successful builds',
  { skip: process.platform === 'win32' },
  () => {
    assert.equal(gate.name, 'bazel-gate');
    assert.equal(gate.if, 'always()');
    assert.deepEqual(gate.needs, ['select', 'impact', 'bazel']);
    const step = gate.steps.at(-1);
    const run = (overrides) =>
      spawnSync('bash', ['-e', '-c', step.run], {
        env: {
          GITHUB_EVENT_NAME: 'pull_request',
          SELECT: 'success',
          IMPACT: 'success',
          BUILD: 'success',
          SELECTED: 'true',
          ...overrides,
        },
      }).status;
    assert.equal(run({}), 0);
    assert.equal(run({ SELECTED: 'false', BUILD: 'skipped' }), 0);
    assert.equal(run({ GITHUB_EVENT_NAME: 'push', IMPACT: 'skipped' }), 0);
    for (const invalid of [
      { SELECT: 'failure' },
      { IMPACT: 'skipped' },
      { IMPACT: 'failure' },
      { BUILD: 'failure' },
      { BUILD: 'cancelled' },
      { BUILD: 'skipped' },
      { SELECTED: '' },
      { SELECTED: 'false', BUILD: 'failure' },
    ])
      assert.notEqual(run(invalid), 0);
  },
);

test('only trusted pushes save Bazel actions and publishers only restore them', () => {
  const find = (job, mode) =>
    job.steps.filter((s) => s.uses?.startsWith('actions/cache/' + mode + '@'));
  const [restore] = find(bazel, 'restore');
  const [save] = find(bazel, 'save');
  assert.equal(save.with.path, '~/.cache/careflow-bazel');
  assert.equal(save.with.path, restore.with.path);
  assert.deepEqual(find(publish, 'restore')[0].with, restore.with);
  assert.deepEqual(find(publish, 'save'), []);
  const { cluster } = workflow('cloud').jobs;
  assert.deepEqual(find(cluster, 'restore')[0].with, restore.with);
  assert.deepEqual(find(cluster, 'save'), []);
  assert.match(
    save.if,
    /^github.event_name == 'push' && github.ref == 'refs\/heads\/main' && steps.actions-cache.outputs.cache-hit != 'true'$/,
  );
  assert.equal(save.with.key, '${{ steps.actions-cache.outputs.cache-primary-key }}');
  assert.ok(
    bazel.steps.indexOf(save) > bazel.steps.findIndex((s) => s.run?.includes('offline.sh')),
  );
  for (const field of [
    'runner.os',
    'runner.arch',
    '.bazelversion',
    'MODULE.bazel.lock',
    'pnpm-lock.yaml',
  ])
    assert.ok(restore.with['restore-keys'].includes(field));
  assert.ok(!JSON.stringify(bazel.steps).includes('pnpm install'));
  assert.ok(!JSON.stringify(workflow('verify')).includes('pnpm build &&'));
});

test('both release workflows and Preview fingerprints include every shared Bazel input', () => {
  const inputs = [
    '.bazelrc',
    '.bazelversion',
    'BUILD.bazel',
    'MODULE.bazel',
    'MODULE.bazel.lock',
    'REPO.bazel',
    'scripts/bazel/image.mjs',
    'scripts/bazel/install.sh',
  ];
  for (const [component, other, source, file] of [
    ['api', 'web', 'cloud', 'Dockerfile'],
    ['web', 'api', 'web', 'apps/web/Dockerfile'],
  ]) {
    const includes = allowlist(
      read(file === 'Dockerfile' ? '.dockerignore' : file + '.dockerignore'),
    );
    const paths = workflow('publish-' + source).on.push.paths;
    for (const input of inputs) {
      assert.ok(includes(input), input);
      assert.ok(paths.includes(input), input);
      const plan = select([input]);
      assert.ok(plan.full || (plan.needed.cluster.length && plan.needed.bazel.length), input);
    }
    assert.ok(includes('apps/' + component + '/BUILD.bazel'));
    assert.ok(!includes('apps/' + other + '/BUILD.bazel'));
    assert.ok(!includes('user.bazelrc'));
    assert.ok(!includes('.local/secrets'));
    const docker = read(file);
    assert.ok(
      docker.includes(
        'bazelisk --batch build --config=ci --repository_cache=/downloads //:' +
          component +
          '_layer',
      ),
    );
    assert.match(docker, /id=careflow-bazel-downloads-v1,target=\/downloads,sharing=locked/);
    assert.ok(docker.indexOf('COPY .bazelversion') < docker.indexOf('RUN bazelisk --version'));
    assert.ok(docker.indexOf('RUN bazelisk --version') < docker.indexOf('COPY . .'));
    assert.doesNotMatch(docker, /type=cache[^\n]*(?:careflow-bazel,|\.cache|output_base)/);
    assert.ok(docker.includes('from=artifacts'));
    assert.doesNotMatch(docker, /pnpm .*build/);
  }
  assert.ok(allowlist(read('apps/web/Dockerfile.dockerignore'))('apps/web/vite.bazel.mjs'));
  assert.match(publish.env.IMAGE_TARGET, /web_image.*api_image/);
  assert.ok(
    publish.steps.some((s) => s.run?.includes('bazelisk run --config=ci "$IMAGE_TARGET"')),
  );
  assert.ok(!publish.steps.some((s) => s.run?.includes('docker build')));
});

test(
  'offline gate fails closed on missing or contradictory rehearsal evidence',
  { skip: process.platform === 'win32' },
  () => {
    const { offline } = workflow('cloud').jobs;
    const run = (overrides) =>
      spawnSync('bash', ['-e', '-c', offline.steps[0].run], {
        env: {
          CLUSTER: 'success',
          TERRAFORM: 'success',
          SELECTED: 'true',
          REHEARSAL: 'success',
          ...overrides,
        },
      }).status;
    assert.equal(run({}), 0);
    assert.equal(run({ SELECTED: 'false', REHEARSAL: 'skipped' }), 0);
    for (const invalid of [
      { TERRAFORM: 'failure' },
      { TERRAFORM: 'cancelled' },
      { CLUSTER: 'skipped' },
      { REHEARSAL: 'skipped' },
      { REHEARSAL: 'failure' },
      { SELECTED: 'false' },
      { SELECTED: '' },
    ])
      assert.notEqual(run(invalid), 0);
  },
);
