import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { allowlist, portals, serves } from './components.mjs';

export function affected(files) {
  // A documentation or API edit in the same push must not invalidate every UI.
  let includes;
  try {
    includes = allowlist(readFileSync('apps/web/Dockerfile.dockerignore', 'utf8'));
  } catch {
    return portals;
  }
  const inputs = files.filter(
    (file) =>
      includes(file) ||
      file.startsWith('apps/web/Dockerfile') ||
      file.startsWith('infra/web/') ||
      file === 'scripts/bazel/release.sh',
  );
  return portals.filter((role) => inputs.some((file) => serves(role, file)));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.env.BEFORE;
  let selected = portals;
  if (/^[a-f0-9]{40}$/.test(base ?? '') && !/^0+$/.test(base)) {
    try {
      const files = execFileSync(
        'git',
        ['diff', '--no-renames', '--name-only', '-z', base, 'HEAD'],
        { encoding: 'utf8' },
      )
        .split('\0')
        .filter(Boolean);
      selected = affected(files);
    } catch {
      console.error('Base unavailable. Rebuilding all three portals.');
    }
  }
  console.log('targets=' + JSON.stringify(selected));
}
