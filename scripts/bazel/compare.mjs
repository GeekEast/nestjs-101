// Check the Bazel output of each migrated package against its pnpm build. Run both builds first.
import { deepStrictEqual } from 'node:assert';
import { execFileSync, execSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  globSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Compiler state records its own install paths and is never imported.
const compilerState = /^[^/]+\.tsbuildinfo$/;

function list(dir) {
  return globSync('**/*', { cwd: dir, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => !compilerState.test(file))
    .sort();
}

// Started by the Dockerfile, the charts and a worker thread. No import or export mentions them.
const deployed = {
  '@careflow/api': [
    'src/main.js',
    'src/cloud/run.js',
    'src/db/migrate.js',
    'src/care/pdf.worker.js',
  ],
};

// TypeScript looks for declarations beside a JavaScript entry point that names none.
function entryPoints({ main, types, exports }) {
  const targets = [main, types, ...Object.values(exports)]
    .flatMap((target) => (typeof target === 'object' ? Object.values(target) : target))
    // Vite reads the source through the development condition. It is not build output.
    .filter((target) => target?.startsWith('./dist/'))
    .flatMap((target) =>
      target.endsWith('.js') ? [target, target.slice(0, -3) + '.d.ts'] : target,
    );
  return [...new Set(targets.map((target) => path.posix.relative('dist', target)))];
}

export function differences(pnpm, bazel, manifest) {
  const [expected, actual] = [list(pnpm), list(bazel)];
  const failures = [];
  for (const file of [...entryPoints(manifest), ...(deployed[manifest.name] ?? [])]) {
    if (!expected.includes(file)) failures.push('pnpm lacks ' + file);
    if (!actual.includes(file)) failures.push('Bazel lacks ' + file);
  }
  for (const file of expected) {
    if (!actual.includes(file)) failures.push('only in pnpm ' + file);
    else if (!readFileSync(path.join(pnpm, file)).equals(readFileSync(path.join(bazel, file))))
      failures.push('different bytes ' + file);
  }
  for (const file of actual)
    if (!expected.includes(file)) failures.push('only in Bazel ' + file);
  return failures;
}

// A bundler handles stylesheets. Here it is enough that the imported file resolves.
const stylesheets =
  'data:text/javascript,' +
  encodeURIComponent(`import { registerHooks } from 'node:module';
registerHooks({
  load: (url, context, next) =>
    url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context),
});`);

const consumers = {
  contracts: {
    extension: 'cts',
    source: `import { kinds, type Fact, type Kind } from '@careflow/contracts';
const first: Kind = kinds[0];
export const version: Fact['version'] = 1;
// @ts-expect-error An unresolved or loose type would accept this.
export const invalid: Kind = 'unknown';
if (first !== 'booked') throw new Error('Unexpected contract');
`,
  },
  'api-client': {
    extension: 'mts',
    source: `import { createApiClient, type paths } from '@careflow/api-client';
const client = createApiClient('patient');
export const route: keyof paths = '/appointments';
// @ts-expect-error An unresolved or loose type would accept this.
export const invalid: keyof paths = '/unknown';
if (typeof client.GET !== 'function') throw new Error('Unexpected client');
`,
  },
  ui: {
    extension: 'mts',
    types: ['@types/react', '@types/react-dom'],
    assets: ['src/theme.css'],
    source: `import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Button } from '@careflow/ui';
// @ts-expect-error An unresolved or loose type would accept this.
export const invalid: ComponentProps<typeof Button> = { disabled: 'unknown' };
const html = renderToStaticMarkup(createElement(Button, null, 'Book'));
if (!/^<button.*Book.*<\\/button>$/.test(html)) throw new Error('Unexpected markup ' + html);
`,
  },
};

// Copy only declared runtime dependencies, each with its own beneath it. pnpm links a package's
// dependencies beside its real location.
function installDependencies({ dependencies = {} }, from, to) {
  for (const name of Object.keys(dependencies)) {
    const real = realpathSync(path.join(from, name));
    const installed = path.join(to, name);
    cpSync(real, installed, { recursive: true, dereference: true });
    const manifest = JSON.parse(readFileSync(path.join(real, 'package.json'), 'utf8'));
    const siblings = path.resolve(real, path.relative(name, '.'));
    installDependencies(manifest, siblings, path.join(installed, 'node_modules'));
  }
}

// Install the output outside the repository so nothing can resolve to the pnpm build.
export function checkConsumer(name, bazel, workspace, manifest) {
  const { extension, source, types = [], assets = [] } = consumers[name];
  const root = mkdtempSync(path.join(tmpdir(), 'careflow-consumer-'));
  try {
    const installed = path.join(root, 'node_modules/@careflow', name);
    cpSync(bazel, path.join(installed, 'dist'), { recursive: true, dereference: true });
    for (const file of assets) cpSync(path.join(bazel, '..', file), path.join(installed, file));
    writeFileSync(path.join(installed, 'package.json'), JSON.stringify(manifest));
    // A real consumer supplies peer dependencies and their types itself.
    const provided = [...Object.keys(manifest.peerDependencies ?? {}), ...types];
    installDependencies(
      { dependencies: Object.fromEntries(provided.map((peer) => [peer, '*'])) },
      path.join(workspace, 'node_modules'),
      path.join(root, 'node_modules'),
    );
    installDependencies(
      manifest,
      path.join(workspace, 'node_modules'),
      path.join(installed, 'node_modules'),
    );
    const file = 'consumer.' + extension;
    writeFileSync(path.join(root, file), source);
    const tsc = createRequire(path.resolve(workspace, 'package.json')).resolve(
      'typescript/bin/tsc',
    );
    const run = (...args) =>
      execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
    run(tsc, '--strict', '--module', 'node16', file);
    run('--import', stylesheets, file.replace('ts', 'js'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// Lay out production dependencies as the API image does, then swap in the Bazel output.
function checkApi(bazel, workspace, manifest) {
  const root = mkdtempSync(path.join(tmpdir(), 'careflow-api-'));
  try {
    execSync(`pnpm --filter ${manifest.name} --prod deploy "${root}"`, { stdio: 'pipe' });
    const contracts = path.join(root, 'node_modules/@careflow/contracts/dist');
    for (const [source, target] of [
      [bazel, path.join(root, 'dist')],
      [output('packages/contracts'), contracts],
    ]) {
      rmSync(target, { recursive: true });
      cpSync(source, target, { recursive: true, dereference: true });
    }
    const exported = execFileSync(process.execPath, ['dist/test/export-openapi.js'], {
      cwd: root,
      encoding: 'utf8',
    });
    const committed = readFileSync(path.join(workspace, 'openapi.json'), 'utf8');
    deepStrictEqual(JSON.parse(exported), JSON.parse(committed));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const output = (workspace) => '.bazel/bin/' + workspace + '/dist';

if (import.meta.main) {
  for (const workspace of [
    'packages/contracts',
    'packages/api-client',
    'packages/ui',
    'apps/api',
  ]) {
    const name = path.basename(workspace);
    const [pnpm, bazel] = [workspace + '/dist', output(workspace)];
    for (const dir of [pnpm, bazel])
      if (!existsSync(dir)) throw new Error('Build ' + dir + ' first');
    const manifest = JSON.parse(readFileSync(workspace + '/package.json', 'utf8'));
    const failures = differences(pnpm, bazel, manifest);
    if (failures.length) throw new Error(name + '\n' + failures.join('\n'));
    console.log(name + ' has ' + list(bazel).length + ' files identical to pnpm.');
    if (name === 'api') {
      checkApi(bazel, workspace, manifest);
      console.log('api exports its OpenAPI contract with production dependencies only.');
    } else {
      checkConsumer(name, bazel, workspace, manifest);
      console.log(name + ' loads and type-checks in a consumer outside the repository.');
    }
  }
}
