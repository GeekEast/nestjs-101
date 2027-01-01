// Check the Bazel output of each migrated package against its pnpm build. Run both builds first.
import { deepStrictEqual } from 'node:assert';
import { execFileSync, execSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { manifest as webAssets } from '../platform/web-assets.mjs';

// Compiler state records its own install paths and is never imported.
const compilerState = /^[^/]+\.tsbuildinfo$/;

export function list(dir) {
  return globSync('**/*', { cwd: dir, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => !compilerState.test(file))
    .sort();
}

// Started by the Dockerfile, the charts and a worker thread, or requested by the browser. No
// import or export mentions them.
const deployed = {
  '@careflow/api': [
    'src/main.js',
    'src/cloud/run.js',
    'src/db/migrate.js',
    'src/care/pdf.worker.js',
  ],
  '@careflow/web': ['portraits/practitioners.webp'],
};

// TypeScript looks for declarations beside a JavaScript entry point that names none.
function entryPoints({ main, types, exports = {} }) {
  const targets = [main, types, ...Object.values(exports)]
    .flatMap((target) => (typeof target === 'object' ? Object.values(target) : target))
    // Vite reads the source through the development condition. It is not build output.
    .filter(Boolean)
    .map((target) => path.posix.normalize(target))
    .filter((target) => target.startsWith('dist/'))
    .flatMap((target) =>
      target.endsWith('.js') ? [target, target.slice(0, -3) + '.d.ts'] : target,
    );
  return [...new Set(targets.map((target) => path.posix.relative('dist', target)))];
}

// pnpm storybook:build writes its gallery inside the library output directory.
const gallery = (file, manifest) =>
  manifest.name === '@careflow/ui' && file.startsWith('storybook/');

export function differences(pnpm, bazel, manifest) {
  const expected = list(pnpm).filter((file) => !gallery(file, manifest));
  const actual = list(bazel);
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
    packaged: true,
    developmentImport: '/node_modules/@careflow/ui/src/controls.tsx',
    styles: ['bg-primary', 'text-on-primary', 'rounded-full', 'min-h-11', 'inline-flex'],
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
    // Icon packages ship thousands of source maps. Nothing here reads them.
    const filter = (file) => !file.endsWith('.map');
    cpSync(real, installed, { recursive: true, dereference: true, filter });
    const manifest = JSON.parse(readFileSync(path.join(real, 'package.json'), 'utf8'));
    const siblings = path.resolve(real, path.relative(name, '.'));
    installDependencies(manifest, siblings, path.join(installed, 'node_modules'));
  }
}

// Set up Vite as Web does. Vite and its plugin are tools from the workspace. Tailwind itself and
// every file it scans must come from the installed package.
function configureVite(name, root, workspace) {
  const tool = (file) => path.resolve(workspace, 'node_modules', file);
  writeFileSync(path.join(root, 'bundle.js'), `export * from '@careflow/${name}';`);
  writeFileSync(
    path.join(root, 'vite.config.mjs'),
    `import tailwindcss from '${pathToFileURL(tool('@tailwindcss/vite/dist/index.mjs'))}';
export default {
  plugins: [tailwindcss()],
  build: {
    outDir: 'bundle',
    minify: false,
    lib: { entry: 'bundle.js', formats: ['es'], cssFileName: 'bundle' },
  },
};`,
  );
  return tool;
}

// The development server follows the "development" export into source, not dist.
export function checkDevelopment(name, root, workspace) {
  const tool = configureVite(name, root, workspace);
  const installed = path.join(root, 'node_modules/@careflow', name);
  const manifest = JSON.parse(readFileSync(path.join(installed, 'package.json'), 'utf8'));
  const entry = path.posix.join(
    '/node_modules/@careflow',
    name,
    manifest.exports['.'].development,
  );
  writeFileSync(
    path.join(root, 'development.mjs'),
    `import { createServer } from '${pathToFileURL(tool('vite/dist/node/index.js'))}';
const server = await createServer({
  server: { middlewareMode: true, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  for (const url of ['/bundle.js', '${entry}'])
    console.log((await server.transformRequest(url)).code);
} finally {
  await server.close();
}`,
  );
  const code = execFileSync(process.execPath, ['development.mjs'], {
    cwd: root,
    encoding: 'utf8',
    stdio: 'pipe',
  });
  for (const file of [entry, consumers[name].developmentImport])
    if (!code.includes(file)) throw new Error('Vite did not resolve ' + file);
}

// Tailwind only generates the utilities it finds in the files it scans.
export function checkStyles(name, root, workspace) {
  const tool = configureVite(name, root, workspace);
  execFileSync(process.execPath, [tool('vite/bin/vite.js'), 'build'], {
    cwd: root,
    stdio: 'pipe',
  });
  const css = globSync('bundle/*.css', { cwd: root })
    .map((file) => readFileSync(path.join(root, file), 'utf8'))
    .join('');
  const missing = consumers[name].styles.filter((style) => !css.includes('.' + style + ' {'));
  if (missing.length) throw new Error('Missing styles ' + missing.join(', '));
}

// Install the output outside the repository so nothing can resolve to the pnpm build.
export function installConsumer(name, root, output, workspace, manifest) {
  const { types = [], packaged } = consumers[name];
  const installed = path.join(root, 'node_modules/@careflow', name);
  const target = packaged ? installed : path.join(installed, 'dist');
  // Bazel makes directory outputs read-only. Write new files instead of copying those modes.
  for (const file of list(output)) {
    const copy = path.join(target, file);
    mkdirSync(path.dirname(copy), { recursive: true });
    writeFileSync(copy, readFileSync(path.join(output, file)));
  }
  if (!packaged) writeFileSync(path.join(installed, 'package.json'), JSON.stringify(manifest));
  // A real consumer supplies peer dependencies and their types itself.
  const provided = [...Object.keys(manifest.peerDependencies ?? {}), ...types];
  const linked = path.join(workspace, 'node_modules');
  installDependencies(
    { dependencies: Object.fromEntries(provided.map((peer) => [peer, '*'])) },
    linked,
    path.join(root, 'node_modules'),
  );
  installDependencies(manifest, linked, path.join(installed, 'node_modules'));
}

export function checkConsumer(name, output, workspace, manifest) {
  const { extension, source, styles } = consumers[name];
  const root = mkdtempSync(path.join(tmpdir(), 'careflow-consumer-'));
  try {
    installConsumer(name, root, output, workspace, manifest);
    const file = 'consumer.' + extension;
    writeFileSync(path.join(root, file), source);
    const tsc = createRequire(path.resolve(workspace, 'package.json')).resolve(
      'typescript/bin/tsc',
    );
    const run = (...args) =>
      execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
    run(tsc, '--strict', '--module', 'node16', file);
    run('--import', stylesheets, file.replace('ts', 'js'));
    if (styles) {
      checkStyles(name, root, workspace);
      checkDevelopment(name, root, workspace);
    }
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
    'apps/web',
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
    } else if (name === 'web') {
      const assets = webAssets(bazel);
      console.log('web links its entry to ' + assets.length + ' publishable hashed assets.');
    } else {
      const installed = consumers[name].packaged ? '.bazel/bin/' + workspace + '/pkg' : bazel;
      checkConsumer(name, installed, workspace, manifest);
      console.log(name + ' loads and type-checks in a consumer outside the repository.');
    }
  }
}
