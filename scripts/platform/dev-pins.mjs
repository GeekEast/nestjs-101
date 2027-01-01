import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
export const git = (...args) => {
  const output = execFileSync('git', args, { encoding: 'utf8' });
  return args[0] === 'cat-file' ? output : output.trimEnd();
};
import { portals } from '../ci/components.mjs';
const dir = 'infra/environments/dev/';
export const targets = {
  ...Object.fromEntries(
    portals.map((name) => [
      name,
      {
        file: dir + name + '-release.json',
        branch: 'automation/promote-' + name,
        chart: 'infra/web',
      },
    ]),
  ),
  api: { file: dir + 'release.json', branch: 'automation/promote-dev', chart: 'infra/chart' },
};

export function validateBase(target, revision, base, read = git) {
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.match(base, /^[0-9a-f]{40}$/);
  read('merge-base', '--is-ancestor', revision, base);
  // A peer may have won the promotion lock after both builds started.
  assert.ok(Object.hasOwn(targets, target));
  const peers = Object.entries(targets)
    .filter(([k]) => k !== target)
    .map(([, v]) => v.file);
  const changes = read('diff', '--no-renames', '--name-only', '-z', revision, base);
  // A rollback can restore the original bytes. A pre-rollback build must
  // still yield, even if the endpoint diff is empty.
  const intervening = read(
    'log',
    '--first-parent',
    '-1',
    '--format=%H',
    revision + '..' + base,
    '--',
    '.',
    ...peers.map((path) => ':(exclude)' + path),
  );
  assert.ok(
    !intervening &&
      (!changes ||
        (changes.endsWith('\0') &&
          changes
            .slice(0, -1)
            .split('\0')
            .every((path) => peers.includes(path)))),
    'Stale build. Publish the latest main.',
  );
}
