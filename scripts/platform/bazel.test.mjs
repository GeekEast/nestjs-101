import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkConsumer, differences } from '../bazel/compare.mjs';
import { expected, notExecuted } from '../bazel/executed.mjs';

const read = (file) => readFileSync(file, 'utf8');

test('Bazel uses the Node.js release pinned in package.json', () => {
  const [, version] = read('MODULE.bazel').match(/node\.toolchain\(node_version = "([^"]+)"\)/);
  assert.equal(version, JSON.parse(read('package.json')).engines.node);
  assert.ok(read('MODULE.bazel.lock').includes(`"${version}-linux_amd64"`));
});

test('Bazel pins an exact release and keeps rule telemetry off', () => {
  assert.match(read('.bazelversion').trim(), /^\d+\.\d+\.\d+$/);
  assert.match(read('.bazelrc'), /^common --repo_env=DO_NOT_TRACK=1$/m);
});

test('the artifact check rejects extra, missing and changed package files', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'careflow-compare-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const manifest = JSON.parse(read('packages/contracts/package.json'));
  const trees = ['pnpm', 'bazel'].map((name) => join(root, name));
  const write = (dir, file, text) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  const reset = () => {
    for (const dir of trees) {
      rmSync(dir, { recursive: true, force: true });
      for (const file of ['src/index.js', 'src/index.d.ts']) write(dir, file, file);
      write(dir, 'tsconfig.tsbuildinfo', dir);
    }
  };
  const [pnpm, bazel] = trees;
  const check = () => differences(pnpm, bazel, manifest);

  reset();
  assert.deepEqual(check(), []);

  write(bazel, 'src/extra.js', '');
  assert.deepEqual(check(), ['only in Bazel src/extra.js']);

  reset();
  for (const dir of trees) rmSync(join(dir, 'src/index.d.ts'));
  assert.deepEqual(check(), ['pnpm lacks src/index.d.ts', 'Bazel lacks src/index.d.ts']);

  reset();
  write(pnpm, 'src/index.js.map', '');
  write(bazel, 'src/index.js', 'changed');
  assert.deepEqual(check(), ['different bytes src/index.js', 'only in pnpm src/index.js.map']);

  // The client names only JavaScript, so its declarations are implied.
  const client = JSON.parse(read('packages/api-client/package.json'));
  for (const dir of trees) write(dir, 'index.js', '');
  const missing = differences(pnpm, bazel, client).filter((line) => line.includes('lacks'));
  assert.deepEqual(missing, ['pnpm lacks index.d.ts', 'Bazel lacks index.d.ts']);
});

test('the consumer check installs only declared runtime dependencies', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'careflow-client-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = 'packages/api-client';
  const output = join(root, 'dist');
  execFileSync(process.execPath, [
    'node_modules/typescript/bin/tsc',
    ...['-p', workspace, '--outDir', output],
    ...['--tsBuildInfoFile', join(root, 'client.tsbuildinfo')],
  ]);
  const manifest = JSON.parse(read(workspace + '/package.json'));
  checkConsumer('api-client', output, workspace, manifest);

  // The workspace still has openapi-fetch installed. Only its declaration moves.
  const { dependencies, ...rest } = manifest;
  const devOnly = { ...rest, devDependencies: { ...rest.devDependencies, ...dependencies } };
  assert.throws(
    () => checkConsumer('api-client', output, workspace, devOnly),
    (error) => /Cannot find module 'openapi-fetch'/.test(error.stdout),
  );
});

test('the artifact check requires every file the API deployment starts', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'careflow-deployed-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const manifest = JSON.parse(read('apps/api/package.json'));
  const trees = ['pnpm', 'bazel'].map((name) => join(root, name));
  const deployed = [
    'src/main.js',
    'src/cloud/run.js',
    'src/db/migrate.js',
    'src/care/pdf.worker.js',
  ];
  const write = (file) => {
    for (const dir of trees) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), file);
    }
  };
  for (const file of ['src/index.js', 'src/index.d.ts', ...deployed]) write(file);
  assert.deepEqual(differences(...trees, manifest), []);
  for (const file of deployed) {
    for (const dir of trees) rmSync(join(dir, file));
    assert.deepEqual(differences(...trees, manifest), [
      'pnpm lacks ' + file,
      'Bazel lacks ' + file,
    ]);
    write(file);
  }
});

test('the offline check names each compile or test that did not really run', () => {
  const actions = Object.entries(expected).flatMap(([mnemonic, labels]) =>
    labels.map((targetLabel) => ({ mnemonic, targetLabel, cacheHit: false })),
  );
  const log = (entries) => entries.map((entry) => JSON.stringify(entry, null, 2)).join('\n');
  assert.deepEqual(notExecuted(log(actions)), []);
  for (const action of actions) {
    const { mnemonic, targetLabel } = action;
    const others = actions.filter((other) => other !== action);
    assert.deepEqual(notExecuted(log(others)), [mnemonic + ' did not run for ' + targetLabel]);
    assert.deepEqual(notExecuted(log([...others, { ...action, cacheHit: true }])), [
      mnemonic + ' came from a cache for ' + targetLabel,
    ]);
  }
});

test('the UI consumer renders a component and requires the stylesheet', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'careflow-ui-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = 'packages/ui';
  const output = join(root, 'dist');
  execFileSync(process.execPath, [
    'node_modules/typescript/bin/tsc',
    ...['-p', workspace, '--outDir', output],
    ...['--tsBuildInfoFile', join(root, 'ui.tsbuildinfo')],
  ]);
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/theme.css'), read(workspace + '/src/theme.css'));
  const manifest = JSON.parse(read(workspace + '/package.json'));
  // The development condition names source, which is not build output.
  assert.deepEqual(differences(output, output, manifest), []);
  checkConsumer('ui', output, workspace, manifest);
  rmSync(join(root, 'src/theme.css'));
  assert.throws(() => checkConsumer('ui', output, workspace, manifest), /theme\.css/);
});
