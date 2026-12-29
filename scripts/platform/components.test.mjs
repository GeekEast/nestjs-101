import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import {
  allowlist,
  compare,
  components,
  fingerprint,
  inputs,
  publisher,
  recipe,
  report,
  snapshot,
} from '../ci/components.mjs';

const ignore = { api: readFileSync('.dockerignore', 'utf8') };
ignore.web = readFileSync('apps/web/Dockerfile.dockerignore', 'utf8');
// A publisher with the same shape as the real one: a build job between two others.
const jobs = (build) =>
  [
    'name: Publish',
    'jobs:',
    '  gate:',
    '    runs-on: ubuntu-latest',
    '',
    '  build:',
    ...build.map((line) => (line ? '    ' + line : '')),
    '',
    '  publish:',
    '    runs-on: ubuntu-latest',
    '',
  ].join('\n');
const build = [
  'runs-on: ubuntu-latest',
  'steps:',
  '  # Build both images.',
  '  - run: |',
  '      docker build --platform linux/amd64 -t review:app .',
  '',
  '      docker build --platform linux/amd64 -f apps/web/Dockerfile -t review:web .',
];

// A commit as the script sees it: every path with a mode and a blob id. The blob id of a file
// is its content here, so a changed file gets a changed id.
function commit(files) {
  const all = {
    Dockerfile: 'FROM base',
    '.dockerignore': ignore.api,
    'apps/web/Dockerfile': 'FROM base',
    'apps/web/Dockerfile.dockerignore': ignore.web,
    'package.json': '{}',
    'pnpm-lock.yaml': 'lock',
    'tsconfig.base.json': '{}',
    'apps/api/tsconfig.json': '{}',
    'apps/api/src/main.ts': 'api',
    'apps/api/src/db/migrations/1.ts': 'migration',
    'apps/api/openapi.json': '{}',
    'apps/api/test/http.test.ts': 'test',
    'packages/contracts/src/index.ts': 'contracts',
    'apps/web/src/main.tsx': 'web',
    'apps/web/test/system.spec.mjs': 'spec',
    'packages/ui/src/button.tsx': 'ui',
    'packages/ui/stories/button.stories.tsx': 'story',
    'packages/api-client/src/index.ts': 'client',
    'docs/labs.md': 'docs',
    [publisher]: jobs(build),
    ...files,
  };
  const entries = Object.entries(all)
    .filter(([, content]) => content !== undefined)
    .map(([path, content]) => ({ mode: '100644', blob: content, path }));
  return snapshot(
    'a'.repeat(40),
    () => entries,
    (blob) => blob,
  );
}
// What a reader of the rendered report sees in place of the character references.
const rendered = (markdown) =>
  markdown.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)));
const rows = (markdown) =>
  markdown.split('\n').filter((line) => /^\| (API|Web) image/.test(line));
const prints = (files) => {
  const { api, web } = commit(files);
  return [api.fingerprint, web.fingerprint];
};

test('the allowlists beside both Dockerfiles are understood', () => {
  const api = allowlist(ignore.api);
  const web = allowlist(ignore.web);
  assert.ok(api('apps/api/src/db/migrations/1.ts'));
  assert.ok(api('tsconfig.base.json'));
  assert.ok(api('test/package.json'));
  assert.ok(!api('apps/api/tsconfig.build.json'));
  assert.ok(!api('apps/api/openapi.json'));
  assert.ok(!api('apps/web/src/main.tsx'));
  assert.ok(web('apps/web/public/portraits/practitioners.webp'));
  assert.ok(web('packages/ui/src/button.tsx'));
  assert.ok(!web('packages/ui/stories/button.stories.tsx'));
  assert.ok(!web('packages/contracts/src/index.ts'));
});

test('an allowlist that the script cannot read exactly is rejected', () => {
  for (const text of [
    '!package.json',
    '*\n!package.json',
    '**\nnode_modules',
    '**\n!**/package.json',
    '**\n!apps/**/src',
    '**\n!apps/api/sr?',
    '**\n!apps/[ab]/src/**',
    '**\n!/package.json',
    '**\n!../secret',
    '**\n!apps/./api',
    '**\n!apps/../docs/**',
    '**\n!apps\\api',
    '**\n!apps/api/',
    '**\n!apps/api/**\napps/api/src/secret.ts',
  ])
    assert.throws(() => allowlist(text), text);
  const allow = allowlist('# comment\n\n**\n!config\n!tsconfig*.json\n');
  assert.ok(allow('config/a/b.json'));
  assert.ok(!allow('configuration.json'));
  assert.ok(!allow('apps/api/tsconfig.json'));
});

test('only a file that may enter an image changes its fingerprint', () => {
  const [api, web] = prints();
  assert.match(api, /^[0-9a-f]{64}$/);
  assert.notEqual(api, web);
  const cases = [
    ['docs/labs.md', false, false],
    ['apps/api/openapi.json', false, false],
    ['apps/api/test/http.test.ts', false, false],
    ['apps/web/test/system.spec.mjs', false, false],
    ['packages/ui/stories/button.stories.tsx', false, false],
    ['apps/api/src/main.ts', true, false],
    ['apps/api/src/db/migrations/1.ts', true, false],
    ['packages/contracts/src/index.ts', true, false],
    ['Dockerfile', true, false],
    ['.dockerignore', true, false],
    ['apps/web/src/main.tsx', false, true],
    ['packages/ui/src/button.tsx', false, true],
    ['packages/api-client/src/index.ts', false, true],
    ['apps/web/Dockerfile', false, true],
    ['pnpm-lock.yaml', true, true],
    ['package.json', true, true],
    ['tsconfig.base.json', true, true],
  ];
  for (const [path, apiChanges, webChanges] of cases) {
    const [nextApi, nextWeb] = prints({ [path]: 'changed' });
    assert.equal(nextApi !== api, apiChanges, path + ' and the API image');
    assert.equal(nextWeb !== web, webChanges, path + ' and the Web image');
  }
  // A new or a removed input counts as well as an edited one.
  assert.notEqual(prints({ 'apps/api/src/new.ts': 'new' })[0], api);
  assert.notEqual(prints({ 'apps/api/src/main.ts': undefined })[0], api);
  assert.deepEqual(prints({ 'apps/api/new.md': 'new' }), [api, web]);
});

test('the build job of the publisher is an input of both images', () => {
  // The text that is hashed is the build job as YAML reads it, in the real workflow too.
  const real = readFileSync(publisher, 'utf8');
  for (const text of [real, real.replace(/\n/g, '\r\n'), jobs(build)])
    assert.deepEqual(
      parse('build:\n' + recipe(text)).build,
      parse(text.replace(/\r\n/g, '\n')).jobs.build,
    );
  assert.match(recipe(real), /docker build --platform linux\/amd64 -t review:app \.\n/);
  assert.doesNotMatch(recipe(real), /publish:|aws|preview-ready/);
  assert.equal(recipe(real.replace(/\n/g, '\r\n')), recipe(real));

  const [api, web] = prints();
  const edited = (change) => prints({ [publisher]: jobs(change(build)) });
  const line = (from, to) => (lines) => lines.map((text) => text.replace(from, to));
  // A command, a platform, an argument, the runner and a comment each change both images.
  for (const [name, change] of [
    ['platform', line('linux/amd64 -t review:app', 'linux/arm64 -t review:app')],
    ['argument', line('-t review:web', '--build-arg A=1 -t review:web')],
    ['option', line('docker build', 'docker build --no-cache')],
    ['runner', line('ubuntu-latest', 'ubuntu-24.04')],
    ['comment', line('# Build both images.', '# Build the images.')],
    ['step', (lines) => [...lines, '  - run: echo done']],
  ]) {
    const [nextApi, nextWeb] = edited(change);
    assert.notEqual(nextApi, api, name);
    assert.notEqual(nextWeb, web, name);
  }
  // Another job, the name of the workflow and the kind of line ending change neither.
  const elsewhere = jobs(build)
    .replace('name: Publish', 'name: Publish previews')
    .replace('  publish:\n    runs-on: ubuntu-latest', '  publish:\n    runs-on: macos-latest')
    .replace('  gate:\n', '  gate:\n    timeout-minutes: 5\n');
  assert.notEqual(elsewhere, jobs(build));
  assert.deepEqual(prints({ [publisher]: elsewhere }), [api, web]);
  assert.deepEqual(prints({ [publisher]: jobs(build).replace(/\n/g, '\r\n') }), [api, web]);
  assert.deepEqual(
    compare(commit({ [publisher]: jobs([...build, '  - run: echo']) }).api, commit().api),
    {
      state: 'changed',
      files: [publisher + ' build job'],
    },
  );

  // Without a build job that builds there is no fingerprint.
  for (const text of [undefined, 'jobs:\n  publish:\n    steps: []\n', jobs(['steps: []'])]) {
    const none = commit({ [publisher]: text });
    assert.match(none.api.error, /Missing the build job of the publisher/);
    assert.match(none.web.error, /Missing the build job of the publisher/);
    assert.equal(compare(none.api, commit().api).state, 'unknown');
  }

  // The publisher passes the workflow of main. The copy in the pull request then counts for
  // nothing, so a pull request cannot choose how its own fingerprint is made.
  const entries = (files) =>
    Object.entries(files).map(([path, blob]) => ({ mode: '100644', blob, path }));
  const tree = {
    Dockerfile: 'FROM base',
    '.dockerignore': ignore.api,
    'apps/web/Dockerfile': 'FROM base',
    'apps/web/Dockerfile.dockerignore': ignore.web,
  };
  const trusted = (files) =>
    snapshot(
      'a'.repeat(40),
      () => entries(files),
      (blob) => blob,
      jobs(build),
    ).api.fingerprint;
  assert.equal(trusted({ ...tree, [publisher]: jobs(['steps: []']) }), trusted(tree));
  assert.equal(
    trusted({ ...tree, [publisher]: jobs([...build, '  - run: echo']) }),
    trusted(tree),
  );
  assert.notEqual(
    snapshot(
      'a'.repeat(40),
      () => entries(tree),
      (blob) => blob,
      jobs([...build, '  - run: echo']),
    ).api.fingerprint,
    trusted(tree),
  );
});

test('a file mode and a rename are part of the fingerprint', () => {
  const entry = (mode, path) => [
    { mode: '100644', blob: 'x', path: 'Dockerfile' },
    { mode: '100644', blob: '**\n!bin\n', path: '.dockerignore' },
    { mode, blob: 'y', path },
  ];
  const print = (mode, path) =>
    fingerprint(inputs(entry(mode, path), (blob) => blob, components.api, jobs(build)));
  assert.notEqual(print('100644', 'bin/run'), print('100755', 'bin/run'));
  assert.notEqual(print('100644', 'bin/run'), print('100644', 'bin/start'));
});

test('a commit without a readable allowlist has no fingerprint and never counts as unchanged', () => {
  const good = commit();
  const broken = commit({ '.dockerignore': '**\n!apps/**/src\n' });
  assert.match(broken.api.error, /Unsupported ignore rule/);
  assert.ok(broken.web.fingerprint);
  assert.equal(compare(broken.api, good.api).state, 'unknown');
  assert.equal(compare(good.api, broken.api).state, 'unknown');
  assert.match(commit({ Dockerfile: undefined }).api.error, /Missing Dockerfile/);

  const missing = snapshot('b'.repeat(40), () => {
    throw Error('bad object');
  });
  assert.equal(compare(good.api, missing.api).state, 'unknown');
  assert.equal(snapshot('main').api.error, 'not available');
  assert.equal(compare(good.api, undefined).state, 'none');
  assert.equal(compare(good.api, commit().api).state, 'same');
  assert.deepEqual(compare(commit({ 'apps/api/src/main.ts': 'next' }).api, good.api), {
    state: 'changed',
    files: ['apps/api/src/main.ts'],
  });
});

test('the report offers reuse only for equal fingerprints within the pull request', () => {
  const shas = { head: 'c'.repeat(40), base: 'd'.repeat(40), previous: 'e'.repeat(40) };
  const base = commit();
  const previous = commit({ 'apps/api/src/main.ts': 'feature' });
  const head = commit({ 'apps/api/src/main.ts': 'feature', 'apps/web/src/main.tsx': 'style' });
  const text = report(shas, { head, base, previous });
  const row = (name) => rendered(text.split('\n').find((line) => line.startsWith('| ' + name)));
  assert.match(
    row('API image'),
    /changed: <code>apps\/api\/src\/main\.ts<\/code> \| same inputs \| could reuse the previous image \|$/,
  );
  assert.match(
    row('Web image'),
    /changed: <code>apps\/web\/src\/main\.tsx<\/code> \| changed: <code>apps\/web\/src\/main\.tsx<\/code> \| needs a build \|$/,
  );
  assert.ok(row('API image').includes('`' + head.api.fingerprint.slice(0, 12) + '`'));
  assert.match(text, /Read only\./);

  // Equal inputs on the base branch are not a reason to reuse. Neither is an unreadable commit.
  const first = report({ ...shas, previous: '' }, { head: base, base });
  assert.equal(first.match(/needs a build/g).length, 2);
  assert.doesNotMatch(first, /could reuse/);
  const unknown = report(shas, { head: base, base, previous: snapshot('f'.repeat(4)) });
  assert.equal(unknown.match(/unknown: not available \| needs a build/g).length, 2);
});

test('the ignore file named after a Dockerfile replaces the root one as in Docker', () => {
  const base = commit();
  const paths = (image) => image.files.map((file) => file.path);
  assert.ok(paths(base.api).includes('.dockerignore'));
  assert.ok(paths(base.api).includes('apps/api/src/main.ts'));

  // Added: the root rules without the API sources. The root file stops being an input.
  const narrow = ignore.api.replace('!apps/api/src/**\n', '');
  assert.notEqual(narrow, ignore.api);
  const added = commit({ 'Dockerfile.dockerignore': narrow });
  assert.ok(paths(added.api).includes('Dockerfile.dockerignore'));
  assert.ok(!paths(added.api).some((path) => path.startsWith('apps/api/src/')));
  assert.ok(!paths(added.api).includes('.dockerignore'));
  assert.notEqual(added.api.fingerprint, base.api.fingerprint);
  assert.deepEqual(compare(added.api, base.api), {
    state: 'changed',
    files: [
      '.dockerignore',
      'Dockerfile.dockerignore',
      'apps/api/src/db/migrations/1.ts',
      'apps/api/src/main.ts',
    ],
  });
  assert.equal(added.web.fingerprint, base.web.fingerprint);
  // An override with the rules of the root file still names another input.
  assert.notEqual(
    commit({ 'Dockerfile.dockerignore': ignore.api }).api.fingerprint,
    base.api.fingerprint,
  );

  // Changed: the override decides, and the root file no longer does.
  const changed = commit({ 'Dockerfile.dockerignore': narrow + '!docs/**\n' });
  assert.notEqual(changed.api.fingerprint, added.api.fingerprint);
  assert.ok(paths(changed.api).includes('docs/labs.md'));
  assert.equal(
    commit({ 'Dockerfile.dockerignore': narrow, '.dockerignore': '**\n' }).api.fingerprint,
    added.api.fingerprint,
  );

  // Removed: the root file applies again.
  assert.equal(
    commit({ 'Dockerfile.dockerignore': undefined }).api.fingerprint,
    base.api.fingerprint,
  );
  assert.equal(compare(base.api, added.api).state, 'changed');

  // Unsupported: no fingerprint, and the readable root file is not used in its place.
  const unsupported = commit({ 'Dockerfile.dockerignore': '**\n!apps/**/src\n' });
  assert.match(unsupported.api.error, /Unsupported ignore rule/);
  assert.equal(unsupported.api.fingerprint, undefined);
  assert.equal(compare(unsupported.api, base.api).state, 'unknown');
  assert.equal(compare(base.api, unsupported.api).state, 'unknown');
  const text = report(
    { head: 'c'.repeat(40), base: 'd'.repeat(40), previous: 'e'.repeat(40) },
    { head: unsupported, base, previous: base },
  );
  assert.match(
    rendered(rows(text)[0]),
    /unknown: Unsupported ignore rule .* \| needs a build \|$/,
  );

  // The Web image has always used its own file. Without it the root file applies, and with
  // neither file there is no fingerprint.
  assert.ok(paths(base.web).includes('apps/web/Dockerfile.dockerignore'));
  assert.ok(!paths(base.web).includes('.dockerignore'));
  const fallback = commit({ 'apps/web/Dockerfile.dockerignore': undefined });
  assert.notEqual(fallback.web.fingerprint, base.web.fingerprint);
  assert.ok(paths(fallback.web).includes('.dockerignore'));
  assert.ok(paths(fallback.web).includes('apps/api/src/main.ts'));
  assert.ok(!paths(fallback.web).includes('apps/web/src/main.tsx'));
  assert.equal(
    commit({ 'apps/web/Dockerfile.dockerignore': '**\n!apps/**/src\n' }).web.fingerprint,
    undefined,
  );
  assert.match(
    commit({ '.dockerignore': undefined }).api.error,
    /Missing Dockerfile or its ignore file/,
  );
});

test('a path or a rule with Markdown characters stays inside one table cell', () => {
  const shas = { head: 'c'.repeat(40), base: 'd'.repeat(40), previous: 'e'.repeat(40) };
  const odd = ['apps/api/src/a|b.ts', 'apps/api/src/c`d.ts', 'apps/api/src/e\nf.ts'];
  const base = commit();
  const head = commit(Object.fromEntries(odd.map((path) => [path, 'x'])));
  // The paths are hashed as they are.
  assert.deepEqual(
    head.api.files.map((file) => file.path).filter((path) => odd.includes(path)),
    odd,
  );
  const expectFive = (text) => {
    const lines = text.split('\n');
    const start = lines.indexOf('|---|---|---|---|---|');
    assert.equal(lines[start + 3], '');
    for (const line of lines.slice(start - 1, start + 3))
      assert.equal(line.split('|').length, 7, line);
    assert.equal(rows(text).length, 2);
    for (const line of rows(text)) assert.doesNotMatch(line.replace(/`[0-9a-f]{12}`/, ''), /`/);
    return rows(text).map(rendered);
  };
  const [api, web] = expectFive(report(shas, { head, base, previous: base }));
  const shown =
    'changed: <code>apps/api/src/a|b.ts</code>, <code>apps/api/src/c`d.ts</code>, <code>apps/api/src/e\\nf.ts</code>';
  assert.ok(api.endsWith(' | ' + shown + ' | ' + shown + ' | needs a build |'), api);
  assert.ok(web.endsWith('| same inputs | same inputs | could reuse the previous image |'));

  // An unsupported rule is quoted in the fingerprint column and in both comparisons.
  const rule = '!apps/a|b`c*<b>_d_';
  const broken = commit({
    '.dockerignore': '**\n' + rule + '\n',
    'apps/web/Dockerfile.dockerignore': '**\n' + rule + '\n',
  });
  for (const snapshots of [
    { head: broken, base, previous: base },
    { head: base, base: broken, previous: broken },
  ]) {
    const text = report(shas, snapshots);
    for (const row of expectFive(text))
      assert.ok(row.includes('unknown: Unsupported ignore rule ' + rule + ' |'), row);
    assert.doesNotMatch(text, /<b>/);
    assert.equal(text.match(/needs a build/g).length, 2);
  }
});

test('fingerprints come from Git objects of the named commit', () => {
  const repo = mkdtempSync(join(tmpdir(), 'careflow-components-'));
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.hooksPath=none',
        '-c',
        'commit.gpgSign=false',
        '-c',
        'core.autocrlf=false',
        ...args,
      ],
      { cwd: repo, encoding: 'utf8' },
    ).trim();
  const write = (path, content) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
  };
  const save = (message) => {
    git('add', '-A');
    git(
      '-c',
      'user.name=Lab',
      '-c',
      'user.email=lab@example.invalid',
      'commit',
      '-q',
      '-m',
      message,
    );
    return git('rev-parse', 'HEAD');
  };
  const cwd = process.cwd();
  try {
    git('init', '-q');
    write('Dockerfile', 'FROM base\n');
    write('.dockerignore', '**\n!apps/api/src/**\n');
    write('apps/web/Dockerfile', 'FROM base\n');
    write('apps/web/Dockerfile.dockerignore', '**\n!apps/web/src/**\n');
    write('apps/api/src/main.ts', 'api\n');
    write('apps/web/src/main.tsx', 'web\n');
    write(publisher, jobs(build));
    const first = save('first');
    write('docs/labs.md', 'docs\n');
    const docs = save('docs');
    write('apps/web/src/main.tsx', 'style\n');
    const style = save('style');
    // The working tree is not read.
    write('apps/api/src/main.ts', 'uncommitted\n');

    process.chdir(repo);
    const [a, b, c] = [first, docs, style].map((sha) => snapshot(sha));
    assert.deepEqual(
      a.api.files.map((file) => file.path),
      ['.dockerignore', publisher + ' build job', 'Dockerfile', 'apps/api/src/main.ts'],
    );
    assert.equal(b.api.fingerprint, a.api.fingerprint);
    assert.equal(b.web.fingerprint, a.web.fingerprint);
    assert.equal(c.api.fingerprint, a.api.fingerprint);
    assert.notEqual(c.web.fingerprint, a.web.fingerprint);
    assert.equal(snapshot('0'.repeat(40)).api.error, 'not available');
  } finally {
    process.chdir(cwd);
    rmSync(repo, { recursive: true, force: true });
  }
});

test('the pull request job reports the inputs without building or writing anything', () => {
  const { jobs } = parse(readFileSync('.github/workflows/bazel.yml', 'utf8'));
  const step = jobs.impact.steps.find((s) => s.run?.includes('scripts/ci/components.mjs'));
  assert.deepEqual(step.env, {
    SPLIT_PORTALS: "${{ vars.CAREFLOW_SPLIT_PREVIEW == 'true' }}",
    HEAD: '${{ github.event.pull_request.head.sha }}',
    BASE: '${{ github.event.pull_request.base.sha }}',
    PREVIOUS: '${{ github.event.before }}',
  });
  assert.equal(jobs.impact.permissions, undefined);
  assert.doesNotMatch(step.run, /docker|aws|gh |git push/);
  const source = readFileSync('scripts/ci/components.mjs', 'utf8');
  assert.deepEqual(
    [...source.matchAll(/execFileSync\('git', \['([\w-]+)'/g)].map((m) => m[1]),
    ['ls-tree', 'cat-file'],
  );
});
