import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const configured = git('config', '--default', '', '--get', 'core.hooksPath');
const hooks = git('rev-parse', '--git-path', 'hooks');
if (configured === '.githooks') {
  console.log('CareFlow hooks already configured for this clone.');
} else if (
  configured ||
  (existsSync(hooks) && readdirSync(hooks).some((file) => !file.endsWith('.sample')))
) {
  throw new Error(
    'Keeping existing hooks. Call node scripts/context.mjs --staged from your pre-commit hook.',
  );
} else {
  git('config', '--local', 'core.hooksPath', '.githooks');
  console.log('Enabled context refresh for this clone.');
}
