import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
