import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parse, parseAllDocuments } from 'yaml';
import { manifest, publish } from './web-assets.mjs';
import { lookup } from './publish.mjs';

const owner = '123456789012';
const region = 'ap-southeast-2';
const repository = owner + '.dkr.ecr.' + region + '.amazonaws.com/careflow-sandbox';
const target = {
  bucket: 'careflow-prod-assets-example',
  host: 'dexample.cloudfront.net',
  owner,
};
const file = 'client-ABCDEFGH.js';

test('only hashed static assets can be mirrored and collisions cannot change prior releases', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cdn-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<script src="/assets/' + file + '"></script>');
  assert.throws(() => manifest(dir), /Missing/);
  writeFileSync(join(dir, 'assets', file), 'bundle');
  const files = manifest(dir);
  for (const invalid of ['secret.json', 'index.html', file + '.map', 'main.js']) {
    const bad = join(dir, 'assets', invalid);
    writeFileSync(bad, 'synthetic');
    assert.throws(() => manifest(dir), /Unexpected/);
    rmSync(bad);
  }
  const sent = [];
  const run = (args) => {
    if (args[0] === 'sts') return owner;
    sent.push(args);
    return '';
  };
  const fetch = async (url) => {
    assert.equal(url, 'https://' + target.host + '/assets/' + file);
    return new globalThis.Response('bundle', {
      headers: {
        'content-type': 'text/javascript',
        'cache-control': 'immutable',
        'access-control-allow-origin': '*',
      },
    });
  };
  await publish(files, target, run, fetch);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][sent[0].indexOf('--if-none-match') + 1], '*');
  assert.ok(sent[0].includes('assets/' + file));
  await assert.rejects(
    publish(files, target, () => '000000000000', fetch),
    /identity/,
  );
  const collision = (hash) => (args) => {
    if (args[0] === 'sts') return owner;
    if (args[1] === 'head-object') return hash;
    throw Object.assign(Error(), { stderr: '(PreconditionFailed)' });
  };
  await publish(files, target, collision(files[0].hash), fetch);
  await assert.rejects(
    publish(files, target, collision('different'), fetch),
    /different bytes/,
  );
  await assert.rejects(
    publish(files, target, run, async () => new globalThis.Response('bundle')),
    /verification/,
  );
});

test('the Web generator pins only its own chart, image and promotion path', () => {
  const input = {
    repository,
    region,
    queue: 'https://sqs.' + region + '.amazonaws.com/' + owner + '/careflow-sandbox-activity',
  };
  assert.throws(
    () =>
      execFileSync(process.execPath, ['scripts/platform/release.mjs', '--gitops', '--web'], {
        input: JSON.stringify(input),
        stdio: 'pipe',
      }),
    /Pass the full Git commit/,
  );
  const [project, set] = parseAllDocuments(
    execFileSync(process.execPath, ['scripts/platform/release.mjs', '--gitops', '--patient'], {
      input: JSON.stringify(input),
      encoding: 'utf8',
    }),
  ).map((d) => d.toJS().spec);
  assert.deepEqual(
    project.namespaceResourceWhitelist.map((k) => k.kind),
    ['Service', 'Rollout'],
  );
  assert.deepEqual(set.generators[0].git.files, [
    { path: 'infra/environments/dev/patient-release.json' },
  ]);
  assert.deepEqual(set.template.spec.ignoreDifferences, [
    { group: '', kind: 'Service', jsonPointers: ['/spec/selector/rollouts-pod-template-hash'] },
  ]);
  assert.deepEqual(set.template.spec.syncPolicy.syncOptions, ['RespectIgnoreDifferences=true']);
  const { source } = set.template.spec;
  assert.equal(source.path, 'infra/web');
  assert.equal(set.template.metadata.name, 'careflow-patient');
  assert.deepEqual(source.helm.valuesObject, {
    image: repository + '@{{ .digest }}',
    portal: 'patient',
    progressive: true,
    revision: '{{ .revision }}',
    local: false,
  });
  const revision = 'a'.repeat(40);
  lookup(
    repository,
    region,
    revision,
    (_, args) => {
      assert.ok(args.includes('imageTag=patient-' + revision));
      return { status: 0, stdout: 'sha256:' + 'b'.repeat(64) };
    },
    'patient-',
  );
  assert.throws(() => lookup(repository, region, revision, () => assert.fail(), 'web-'));
  const workflow = (name) =>
    parse(readFileSync('.github/workflows/publish-' + name + '.yml', 'utf8'));
  assert.equal(workflow('web').jobs.portals.with.portal, '${{ matrix.portal }}');
  for (const file of ['apps/web/src/style.css', 'apps/web/src/design/preview.css']) {
    const css = readFileSync(file, 'utf8');
    assert.doesNotMatch(
      css,
      /#[\da-f]{3,8}\b|\b(?:rgb|hsl|oklch)a?\(/i,
      file + ' must use semantic colours',
    );
  }
  assert.ok(workflow('web').on.push.paths.includes('apps/web/**'));
  for (const [name, dirs] of [
    ['web', ['apps/web', 'packages/api-client', 'packages/ui']],
    ['cloud', ['apps/api', 'packages/contracts']],
  ]) {
    const paths = workflow(name).on.push.paths;
    for (const dir of dirs) {
      const start = paths.indexOf(dir + '/**');
      assert.ok(start >= 0 && paths.indexOf('!' + dir + '/catalog-info.yaml') > start);
    }
  }
  assert.ok(
    !workflow('cloud').on.push.paths.some((p) =>
      [
        'apps/**',
        'packages/**',
        'apps/web/**',
        'packages/api-client/**',
        'packages/ui/**',
      ].includes(p),
    ),
  );
  assert.ok(
    !workflow('web').on.push.paths.some(
      (p) => p.startsWith('infra/environments') || p.startsWith('apps/api'),
    ),
  );
});
