// Check the Bazel output of the contracts package against its pnpm build. Run both builds first.
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  globSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Compiler state records its own install paths and is never imported.
const excluded = 'tsconfig.tsbuildinfo';

function list(dir) {
  return globSync('**/*', { cwd: dir, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => file !== excluded)
    .sort();
}

function entryPoints({ main, types, exports }) {
  const targets = [main, types, ...Object.values(exports).flatMap(Object.values)];
  return [...new Set(targets)].map((target) => path.posix.relative('dist', target));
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

// Install the output outside the repository so nothing can resolve to the pnpm build.
export function checkConsumer(bazel, packageJson) {
  const root = mkdtempSync(path.join(tmpdir(), 'careflow-consumer-'));
  try {
    const installed = path.join(root, 'node_modules/@careflow/contracts');
    cpSync(bazel, path.join(installed, 'dist'), { recursive: true, dereference: true });
    cpSync(packageJson, path.join(installed, 'package.json'));
    writeFileSync(
      path.join(root, 'consumer.cts'),
      `import { kinds, type Fact, type Kind } from '@careflow/contracts';
const first: Kind = kinds[0];
export const version: Fact['version'] = 1;
// @ts-expect-error An unresolved or loose type would accept this.
export const invalid: Kind = 'unknown';
if (first !== 'booked') throw new Error('Unexpected contract');
`,
    );
    const tsc = createRequire(path.resolve(packageJson)).resolve('typescript/bin/tsc');
    execFileSync(process.execPath, [tsc, '--strict', '--module', 'node16', 'consumer.cts'], {
      cwd: root,
      stdio: 'inherit',
    });
    execFileSync(process.execPath, ['consumer.cjs'], { cwd: root, stdio: 'inherit' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const packageJson = 'packages/contracts/package.json';
  const [pnpm, bazel] = ['packages/contracts/dist', '.bazel/bin/packages/contracts/dist'];
  for (const dir of [pnpm, bazel])
    if (!existsSync(dir)) throw new Error('Build ' + dir + ' first');
  const failures = differences(pnpm, bazel, JSON.parse(readFileSync(packageJson, 'utf8')));
  if (failures.length) throw new Error(failures.join('\n'));
  for (const file of list(bazel)) console.log('identical ' + file);
  checkConsumer(bazel, packageJson);
  console.log('A consumer outside the repository loads and type-checks the Bazel output.');
}
