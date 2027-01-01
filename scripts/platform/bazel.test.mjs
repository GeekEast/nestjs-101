import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  checkConsumer,
  checkDevelopment,
  checkStyles,
  differences,
  installConsumer,
} from '../bazel/compare.mjs';
import { actionsFromLog, configuration, expected, notExecuted } from '../bazel/executed.mjs';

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

test('cache hits restore first-party declarations without requesting npm trees', () => {
  const rc = read('.bazelrc');
  assert.deepEqual(
    [...rc.matchAll(/^common --remote_download_outputs=(\S+)/gm)].map((m) => m[1]),
    ['toplevel'],
  );
  const patterns = [...rc.matchAll(/^common --remote_download_regex=(\S+)/gm)].map(
    (m) => new RegExp(m[1]),
  );
  const restore = (file) => patterns.some((p) => p.test('bazel-out/k8-fastbuild/bin/' + file));
  for (const target of expected.TsProject) {
    const dir = target.slice(2).split(':')[0];
    for (const ext of ['js', 'd.ts', 'd.ts.map'])
      assert.ok(restore(dir + '/dist/src/index.' + ext), dir);
  }
  for (const file of [
    'node_modules/.aspect_rules_js/npm/pkg/dist/index.js',
    'external/npm/packages/ui/dist/index.d.ts',
    'apps/api/node_modules/rxjs/dist/index.js',
    'packages/ui/src/index.ts',
  ])
    assert.ok(!restore(file), file);
});

test('an idle build can have an empty execution log without proving offline execution', () => {
  assert.deepEqual(actionsFromLog(''), []);
  assert.ok(notExecuted('').length);
  assert.deepEqual(actionsFromLog('{\n "cacheHit":true\n}\r\n{\n "cacheHit":false\n}'), [
    { cacheHit: true },
    { cacheHit: false },
  ]);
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
    labels.map((targetLabel) => ({
      mnemonic,
      targetLabel,
      cacheHit: false,
      inputs: (configuration[targetLabel] ?? []).map((file) => ({ path: 'out/bin/' + file })),
    })),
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

  const bundle = actions.find((action) => action.targetLabel === '//apps/web:web');
  for (const file of ['apps/web/tsconfig.json', 'tsconfig.base.json']) {
    const inputs = bundle.inputs.filter((input) => input.path !== 'out/bin/' + file);
    const others = actions.filter((action) => action !== bundle);
    assert.deepEqual(notExecuted(log([...others, { ...bundle, inputs }])), [
      'Vite does not declare ' + file + ' for //apps/web:web',
    ]);
  }
});

test('the packaged UI files are enough to bundle and develop with Vite', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'careflow-ui-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = 'packages/ui';
  const output = join(root, 'package');
  execFileSync(process.execPath, [
    'node_modules/typescript/bin/tsc',
    ...['-p', workspace, '--outDir', join(output, 'dist')],
    ...['--tsBuildInfoFile', join(root, 'ui.tsbuildinfo')],
  ]);
  mkdirSync(join(output, 'src'));
  const sources = globSync('*.{ts,tsx}', { cwd: workspace + '/src' });
  for (const file of ['package.json', 'src/theme.css', ...sources.map((s) => 'src/' + s)])
    writeFileSync(join(output, file), read(workspace + '/' + file));
  const manifest = JSON.parse(read(workspace + '/package.json'));
  chmodSync(output, 0o555); // As Bazel leaves it.
  installConsumer('ui', root, output, workspace, manifest);
  chmodSync(output, 0o755);
  checkStyles('ui', root, workspace);
  checkDevelopment('ui', root, workspace);

  // The checkout still has these files. Only the installed package loses them.
  const installed = join(root, 'node_modules/@careflow/ui/src');
  rmSync(join(installed, 'index.ts'));
  assert.throws(
    () => checkDevelopment('ui', root, workspace),
    /Failed to resolve import "@careflow\/ui"/,
  );
  checkStyles('ui', root, workspace);
  for (const file of globSync('*.tsx', { cwd: installed })) rmSync(join(installed, file));
  assert.throws(() => checkStyles('ui', root, workspace), /Missing styles bg-primary/);
  rmSync(join(installed, 'theme.css'));
  assert.throws(() => checkStyles('ui', root, workspace), /theme\.css/);
});

test('a Storybook gallery is not library output', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'careflow-gallery-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const manifest = JSON.parse(read('packages/ui/package.json'));
  const [pnpm, bazel] = ['pnpm', 'bazel'].map((name) => join(root, name));
  const write = (dir, file) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), file);
  };
  for (const dir of [pnpm, bazel])
    for (const file of ['index.js', 'index.d.ts']) write(dir, file);
  write(pnpm, 'storybook/index.html');
  write(pnpm, 'storybook/assets/story.js');
  assert.deepEqual(differences(pnpm, bazel, manifest), []);
  write(pnpm, 'extra.js');
  assert.deepEqual(differences(pnpm, bazel, manifest), ['only in pnpm extra.js']);
  write(bazel, 'storybook/index.html');
  assert.deepEqual(differences(pnpm, bazel, manifest), [
    'only in pnpm extra.js',
    'only in Bazel storybook/index.html',
  ]);
});

test('the artifact check requires the Web entry and the portraits it requests', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'careflow-web-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const manifest = JSON.parse(read('apps/web/package.json'));
  const trees = ['pnpm', 'bazel'].map((name) => join(root, name));
  const required = ['index.html', 'portraits/practitioners.webp'];
  const write = (file) => {
    for (const dir of trees) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), file);
    }
  };
  for (const file of required) write(file);
  assert.deepEqual(differences(...trees, manifest), []);
  for (const file of required) {
    for (const dir of trees) rmSync(join(dir, file));
    assert.deepEqual(differences(...trees, manifest), [
      'pnpm lacks ' + file,
      'Bazel lacks ' + file,
    ]);
    write(file);
  }
});
