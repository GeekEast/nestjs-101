// Compare the Bazel output of the contracts package with its pnpm build. Run both builds first.
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';

const [expected, actual] = ['packages/contracts/dist', '.bazel/bin/packages/contracts/dist'];
// Compiler state records its own install paths and is never imported.
const files = globSync('src/**/*.{js,ts,map}', { cwd: expected }).sort();
if (!files.length) throw new Error('Run pnpm --filter @careflow/contracts build first');
for (const file of files) {
  const same = readFileSync(path.join(expected, file)).equals(
    readFileSync(path.join(actual, file)),
  );
  console.log((same ? 'identical ' : 'DIFFERENT ') + file);
  if (!same) process.exitCode = 1;
}
