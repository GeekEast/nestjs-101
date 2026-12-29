// Bazel supplies one declared layer. BuildKit adds the pinned base and native runtime.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [component, tag, ...extra] = process.argv.slice(2);
if (
  !['api', 'web', 'patient', 'clinician', 'support'].includes(component) ||
  !tag ||
  tag.startsWith('-') ||
  extra.length
)
  throw Error('Expected one local image tag');
const dir = mkdtempSync(join(tmpdir(), 'careflow-layer-'));
try {
  copyFileSync(component + '.tar', join(dir, 'layer.tar'));
  execFileSync(
    'docker',
    [
      'build',
      '--platform',
      'linux/amd64',
      ...(component === 'api' ? [] : ['--build-arg', 'PORTAL=' + component]),
      '--build-context',
      'artifacts=' + dir,
      '-f',
      component === 'api' ? 'Dockerfile' : 'apps/web/Dockerfile',
      '-t',
      tag,
      '.',
    ],
    { cwd: process.env.BUILD_WORKSPACE_DIRECTORY, stdio: 'inherit' },
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
