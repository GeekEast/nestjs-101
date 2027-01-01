// Manual comparison. Only clean the temporary output base. Never publish execution logs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { gunzipSync } from 'node:zlib';
import { list } from './compare.mjs';
import { actionsFromLog, expected } from './executed.mjs';

const portals = ['patient', 'clinician', 'support'];
const targets = ['//apps/api:api', ...portals.map((p) => '//apps/web:' + p)];
const compilers = [...expected.TsProject, ...targets.slice(1)].sort();
const outputs = [
  ...expected.TsProject.map((t) => t.slice(2).split(':')[0] + '/dist'),
  ...portals.map((p) => 'apps/web/' + p + '-dist'),
];

function hash(dir) {
  const files = list(dir);
  assert.ok(files.length, 'Empty output directory ' + dir);
  const digest = createHash('sha256');
  for (const file of files) {
    digest.update(file + '\0');
    digest.update(
      createHash('sha256')
        .update(readFileSync(join(dir, file)))
        .digest(),
    );
  }
  return digest.digest('hex');
}

function compare(root, run) {
  const cache = '--disk_cache=' + join(root, 'cache');
  const log = join(root, 'actions.json');
  const profile = join(root, 'trace.gz');
  const flags = ['--config=ci', cache, '--jobs=4'];
  run('fetch', ...flags, ...targets);
  const bin = run('info', 'bazel-bin');
  const execRoot = run('info', 'execution_root');
  let baseline;
  function build(mode, round, phase, affected = []) {
    const single = phase === 'patient';
    if (phase === 'clean') run('clean');
    const start = performance.now();
    run(
      'build',
      ...flags,
      '--nofetch',
      '--noshow_progress',
      '--profile=' + profile,
      '--execution_log_json_file=' + log,
      ...(mode === 'all' ? ['--remote_download_outputs=all'] : []),
      ...(single ? ['//apps/web:patient'] : targets),
    );
    const ms = Math.round(performance.now() - start);
    const treesToCheck = single ? ['apps/web/patient-dist'] : outputs;
    const hashes = Object.fromEntries(treesToCheck.map((p) => [p, hash(join(bin, p))]));
    baseline ??= hashes;
    const undo = phase.startsWith('undo-');
    const changed = treesToCheck.filter((p) => hashes[p] !== baseline[p]);
    assert.deepEqual(changed, undo ? [] : affected.map((p) => 'apps/web/' + p + '-dist'));
    const actions = actionsFromLog(readFileSync(log, 'utf8'));
    const builds = actions.filter((a) => ['Vite', 'TsProject'].includes(a.mnemonic));
    const packages = actions.filter((a) => a.mnemonic === 'NpmPackageExtract');
    // A declared package directory can exist even when its files are deferred.
    const files = packages.flatMap((a) => a.actualOutputs);
    const writtenFiles = files.filter((o) => existsSync(join(execRoot, o.path))).length;
    if (phase === 'clean') {
      assert.deepEqual(builds.map((a) => a.targetLabel).sort(), compilers);
      assert.ok(files.length);
      for (const a of [...builds, ...packages]) assert.equal(!!a.cacheHit, mode !== 'seed');
      if (mode === 'all') assert.equal(writtenFiles, files.length);
      if (mode === 'default') assert.equal(writtenFiles, 0);
    } else {
      assert.deepEqual(
        builds.map((a) => a.targetLabel).sort(),
        affected.map((p) => '//apps/web:' + p).sort(),
      );
      for (const a of builds) assert.equal(!!a.cacheHit, undo);
    }
    const { traceEvents } = JSON.parse(gunzipSync(readFileSync(profile)));
    const npmSpans = traceEvents.filter(
      (e) =>
        e.cat === 'critical path component' &&
        e.name.startsWith("action 'Extracting npm package"),
    );
    const longestNpmMs = Math.round(Math.max(0, ...npmSpans.map((e) => e.dur)) / 1000);
    const hits = builds.filter((a) => a.cacheHit).length;
    console.log(
      JSON.stringify({
        round,
        mode,
        phase,
        ms,
        longestNpmMs,
        packages: packages.length,
        files: files.length,
        writtenFiles,
        hits,
        compiled: builds.length - hits,
        ...(mode === 'seed' && { hashes }),
      }),
    );
  }
  build('seed', 0, 'clean');
  for (const round of [1, 2, 3]) {
    for (const mode of round % 2 ? ['all', 'default'] : ['default', 'all']) {
      for (const phase of ['clean', 'warm', 'patient']) build(mode, round, phase);
    }
  }
  // Probe misses separately so editing shared inputs cannot warm the timed runs.
  for (const mode of ['all', 'default']) {
    build(mode, 'edit', 'clean');
    function edit(name, file, marker, affected) {
      const path = join(cwd, 'apps/web/src', file);
      const before = readFileSync(path);
      writeFileSync(path, Buffer.concat([before, Buffer.from('\n' + marker + '\n')]));
      build(mode, 'edit', name, affected);
      writeFileSync(path, before);
      build(mode, 'edit', 'undo-' + name, affected);
    }
    edit('entry', 'patient/main.tsx', `document.documentElement.dataset.probe = "${mode}";`, [
      'patient',
    ]);
    edit('shared', 'style.css', `:root { --careflow-${mode}-probe: 1; }`, portals);
  }
}

const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const root = mkdtempSync(join(tmpdir(), 'cf-bazel-'));
const cwd = join(root, 'work');
const run = (...args) =>
  execFileSync(
    'bazelisk',
    [
      '--nohome_rc',
      '--nosystem_rc',
      '--output_user_root=' + join(root, 'user'),
      '--output_base=' + join(root, 'out'),
      ...args,
    ],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  ).trim();
try {
  mkdirSync(cwd);
  const archive = join(root, 'source.tar');
  execFileSync('git', ['archive', '--output', archive, revision]);
  execFileSync('tar', ['-xf', archive], { cwd });
  console.log(
    JSON.stringify({
      revision,
      platform: process.platform,
      bazel: run('version', '--gnu_format'),
    }),
  );
  compare(root, run);
} finally {
  try {
    if (existsSync(join(root, 'out'))) run('shutdown');
  } finally {
    rmSync(root, { recursive: true, maxRetries: 3, retryDelay: 500 });
  }
}
