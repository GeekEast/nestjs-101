// Check the Bazel output of each migrated package against its pnpm build. Run both builds first.
import { execFileSync } from 'node:child_process';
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

// TypeScript looks for declarations beside a JavaScript entry point that names none.
function entryPoints({ main, types, exports }) {
  const targets = [main, types, ...Object.values(exports)]
    .flatMap((target) => (typeof target === 'object' ? Object.values(target) : target))
    .filter(Boolean)
    .flatMap((target) =>
      target.endsWith('.js') ? [target, target.slice(0, -3) + '.d.ts'] : target,
    );
  return [...new Set(targets.map((target) => path.posix.relative('dist', target)))];
}

export function differences(pnpm, bazel, manifest) {
  const [expected, actual] = [list(pnpm), list(bazel)];
  const failures = [];
  for (const file of entryPoints(manifest)) {
    if (!expected.includes(file)) failures.push('pnpm lacks entry point ' + file);
    if (!actual.includes(file)) failures.push('Bazel lacks entry point ' + file);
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
    dependency: 'openapi-fetch',
    source: `import { createApiClient, type paths } from '@careflow/api-client';
const client = createApiClient('patient');
export const route: keyof paths = '/appointments';
// @ts-expect-error An unresolved or loose type would accept this.
export const invalid: keyof paths = '/unknown';
if (typeof client.GET !== 'function') throw new Error('Unexpected client');
`,
  },
};

// Install the output outside the repository so nothing can resolve to the pnpm build.
export function checkConsumer(name, bazel, workspace) {
  const { extension, dependency, source } = consumers[name];
  const root = mkdtempSync(path.join(tmpdir(), 'careflow-consumer-'));
  try {
    const modules = path.join(root, 'node_modules');
    if (dependency) {
      // pnpm keeps a package and its own dependencies in one node_modules directory.
      const store = path.dirname(
        realpathSync(path.join(workspace, 'node_modules', dependency)),
      );
      cpSync(store, modules, { recursive: true, dereference: true });
    }
    const installed = path.join(modules, '@careflow', name);
    cpSync(bazel, path.join(installed, 'dist'), { recursive: true, dereference: true });
    cpSync(path.join(workspace, 'package.json'), path.join(installed, 'package.json'));
    const file = 'consumer.' + extension;
    writeFileSync(path.join(root, file), source);
    const tsc = createRequire(path.resolve(workspace, 'package.json')).resolve(
      'typescript/bin/tsc',
    );
    const run = (...args) =>
      execFileSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
    run(tsc, '--strict', '--module', 'node16', file);
    run(file.replace('ts', 'js'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  for (const name of Object.keys(consumers)) {
    const workspace = 'packages/' + name;
    const [pnpm, bazel] = [workspace + '/dist', '.bazel/bin/' + workspace + '/dist'];
    for (const dir of [pnpm, bazel])
      if (!existsSync(dir)) throw new Error('Build ' + dir + ' first');
    const manifest = JSON.parse(readFileSync(workspace + '/package.json', 'utf8'));
    const failures = differences(pnpm, bazel, manifest);
    if (failures.length) throw new Error(name + '\n' + failures.join('\n'));
    for (const file of list(bazel)) console.log('identical ' + name + '/' + file);
    checkConsumer(name, bazel, workspace);
    console.log(name + ' loads and type-checks in a consumer outside the repository.');
  }
}
