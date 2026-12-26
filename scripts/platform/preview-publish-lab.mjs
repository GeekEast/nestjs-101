// Exercise the workflow's build step, a real loopback registry and a disposable Git remote.
// Use tiny synthetic contexts with the project's two Docker allowlists.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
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
import { parse } from 'yaml';
import { publisher, snapshot } from '../ci/components.mjs';
import { file, gitStore } from './preview-record.mjs';
import { commit, deliver, fingerprints, plan, selection, tag } from './preview-selective.mjs';

const workflow = readFileSync(publisher, 'utf8');
const script = parse(workflow).jobs.build.steps[0].run;
const lab = 'preview-lab-' + randomUUID();
const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
const run = (cmd, args, options) =>
  execFileSync(cmd, args, { encoding: 'utf8', ...options }).trim();
const docker = (...args) => run('docker', args);
const root = mkdtempSync(join(tmpdir(), 'preview-publish-'));
const origin = join(root, 'origin');
const git = (...args) =>
  run('git', ['-c', 'core.hooksPath=no-hooks', '-c', 'commit.gpgSign=false', ...args], {
    cwd: origin,
  });
const local = (image) => image.replace('review:', lab + ':');
const cleanup = new Set();
let container;
try {
  mkdirSync(origin);
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  const remote = join(root, 'state.git');
  git('init', '-q', '--bare', remote);
  mkdirSync(join(root, 'writer'));
  const store = gitStore(remote, join(root, 'writer'));
  for (const dir of ['apps/api/src', 'apps/web/src'])
    mkdirSync(join(origin, dir), { recursive: true });
  for (const path of ['.dockerignore', 'apps/web/Dockerfile.dockerignore'])
    writeFileSync(join(origin, path), readFileSync(path));
  for (const name of ['api', 'web']) {
    writeFileSync(join(origin, 'apps', name, 'src', 'index'), 'original');
    writeFileSync(
      join(origin, name === 'api' ? 'Dockerfile' : 'apps/web/Dockerfile'),
      'FROM scratch\nCOPY apps/' + name + '/src/index package.json /app/\n',
    );
  }
  // On Docker Desktop, docker push uses the engine VM's loopback, not the host's.
  const host = '127.0.0.1:' + randomInt(49152, 65536);
  container = docker(
    'run',
    '--rm',
    '-d',
    '--network',
    'host',
    '-e',
    'REGISTRY_HTTP_ADDR=' + host,
    '--name',
    lab,
    'registry:2.8.3@sha256:a3d8aaa63ed8681a604f1dea0aa03f100d5895b6a58ace528858a7b332415373',
  );
  const lookup = (key) => {
    const { stderr: headers } = spawnSync(
      'docker',
      [
        'exec',
        container,
        'wget',
        '-S',
        '--spider',
        '-T',
        '10',
        '--header',
        'Accept: application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json',
        'http://' + host + '/v2/lab/manifests/' + key,
      ],
      { encoding: 'utf8' },
    );
    if (/HTTP\/\S+ 404 /.test(headers)) return;
    assert.match(headers, /HTTP\/\S+ 200 /);
    return /Docker-Content-Digest: (sha256:[a-f0-9]{64})/i.exec(headers)[1];
  };
  for (const [scenario, path, expected] of [
    ['cold', 'package.json', ['app', 'web', 'sqs']],
    ['web', 'apps/web/src/index', ['web']],
    ['docs', 'README.md', []],
    ['api', 'apps/api/src/index', ['app']],
    ['shared', 'package.json', ['app', 'web']],
  ]) {
    writeFileSync(join(origin, path), scenario);
    git('add', '-A');
    git(
      '-c',
      'user.name=Lab',
      '-c',
      'user.email=lab@example.invalid',
      'commit',
      '-qm',
      scenario,
    );
    const head = git('rev-parse', 'HEAD');
    const cwd = join(root, scenario);
    mkdirSync(cwd);
    const before = process.cwd();
    let inputs;
    try {
      process.chdir(origin);
      inputs = snapshot(head, undefined, undefined, workflow);
    } finally {
      process.chdir(before);
    }
    const choice = plan(store.read(), 18, head, fingerprints(inputs), lookup);
    const builds = [];
    const pushes = [];
    // Use a local origin and isolated Docker tags. Trace the real shell commands.
    const source = 'https://github.com/GeekEast/nestjs-101.git';
    assert.ok(script.includes(source));
    const shell = script.replace(source, '"$ORIGIN"').replaceAll('review:', lab + ':');
    const trace = spawnSync(bash, ['--noprofile', '--norc', '-exo', 'pipefail', '-c', shell], {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        REVISION: head,
        BUILD_IMAGES: selection(choice),
        RUNNER_TEMP: cwd.replaceAll('\\', '/'),
        ORIGIN: origin.replaceAll('\\', '/'),
      },
    });
    cleanup.add(local('review:app'));
    cleanup.add(local('review:web'));
    assert.equal(trace.status, 0, trace.error?.message ?? trace.stderr);
    for (const line of trace.stderr.split('\n'))
      if (line.startsWith('+ docker build ')) builds.push(/-t \S+:(app|web) /.exec(line)[1]);
    const tar = join(cwd, 'review.tar');
    assert.equal(existsSync(tar), expected.length > 0);
    if (existsSync(tar)) docker('load', '-i', tar);
    const record = deliver(choice, 'a'.repeat(64), lookup, (key, image) => {
      if (image === 'review:sqs') {
        cleanup.add(local(image));
        run('docker', ['build', '-q', '-t', local(image), '-'], {
          input: 'FROM scratch\nLABEL fixture=emulator\n',
        });
        builds.push('sqs');
      }
      const ref = host + '/lab:' + key;
      cleanup.add(ref);
      docker('tag', local(image), ref);
      docker('push', ref);
      pushes.push(image.split(':')[1]);
    });
    assert.deepEqual(builds.sort(), expected.sort());
    assert.deepEqual(pushes.sort(), expected);
    assert.equal(
      commit(record, 18, head, store, () => head),
      'written',
    );
    const { release } = JSON.parse(store.read().get(file(18)));
    assert.equal(release.head, head);
    for (const name of ['api', 'web'])
      assert.equal(lookup(tag(18, name, release[name])), release[name].digest);
    console.log(scenario + ' verified. Built ' + builds.length + ', pushed ' + pushes.length);
  }
} finally {
  if (container) docker('rm', '-f', container);
  if (cleanup.size) spawnSync('docker', ['image', 'rm', ...cleanup]);
  rmSync(root, { recursive: true, force: true });
}
