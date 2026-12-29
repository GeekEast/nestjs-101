import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { parse, parseAllDocuments } from 'yaml';
const revision = 'a'.repeat(40);
const repo = { full_name: 'GeekEast/nestjs-101' };
const pr = {
  number: 18,
  state: 'open',
  head: { repo, sha: revision },
  base: { repo, ref: 'main' },
  user: { login: 'GeekEast' },
  labels: [{ name: 'preview' }],
};
const run = (script, input, ...args) =>
  execFileSync(process.execPath, ['scripts/platform/' + script + '.mjs', ...args], {
    encoding: 'utf8',
    input: JSON.stringify(input),
    env: { ...process.env, REVISION: revision },
  });
test('only the current owner PR with an explicit opt-in on the source repository is eligible', () => {
  const gate = (input) => run('eligible-preview', input);
  assert.equal(gate([pr]), '18');
  for (const patch of [
    { state: 'closed' },
    { head: { ...pr.head, repo: null } },
    { head: { ...pr.head, repo: { full_name: 'example/fork' } } },
    { head: { repo, sha: 'b'.repeat(40) } },
    { user: { login: 'someone' } },
    { base: { repo, ref: 'next' } },
    { labels: [{ name: 'preview-ready' }] },
    { number: '18;echo' },
  ])
    assert.equal(gate([{ ...pr, ...patch }]), '');
  assert.equal(gate([pr, pr]), '');
});
test('only a rehearsal that succeeded in the triggering run attempt allows publishing', () => {
  const cloud = parse(readFileSync('.github/workflows/cloud.yml', 'utf8'));
  const name = cloud.jobs.cluster.steps.find((s) => s.id === 'preview').name;
  const attempt = (conclusion, job = 'success') => ({
    jobs: [
      {
        name: 'cluster',
        conclusion: job,
        steps: [
          { name: 'Select the checks this change needs', conclusion: 'success' },
          { name, conclusion },
        ],
      },
      { name: 'offline', conclusion: 'success' },
      { name: 'terraform', conclusion: 'success' },
    ],
  });
  const rehearsed = (input) => run('rehearsed', input);
  assert.equal(rehearsed(attempt('success')), 'rehearsed');
  for (const name of ['offline', 'cluster', 'terraform']) {
    const { jobs } = attempt('success');
    const selected = jobs.find((j) => j.name === name);
    assert.equal(rehearsed({ jobs: jobs.filter((j) => j !== selected) }), '');
    assert.equal(rehearsed({ jobs: [...jobs, selected] }), '');
    selected.conclusion = 'failure';
    assert.equal(rehearsed({ jobs }), '');
  }
  // A documentation change passes the required job without the rehearsal.
  assert.equal(rehearsed(attempt('skipped')), '');
  assert.equal(rehearsed(attempt('failure', 'failure')), '');
  assert.equal(rehearsed(attempt('success', 'failure')), '');
  assert.equal(rehearsed(attempt('success', 'cancelled')), '');
  assert.equal(rehearsed({ jobs: [] }), '');
  assert.equal(rehearsed({ jobs: [{ ...attempt('success').jobs[0], name: 'other' }] }), '');
  const renamed = attempt('success');
  renamed.jobs[0].steps[1].name = 'Rehearse';
  assert.equal(rehearsed(renamed), '');
  // A second step with the same name cannot stand in for a skipped one.
  const twice = attempt('skipped');
  twice.jobs[0].steps.push({ name, conclusion: 'success' });
  assert.equal(rehearsed(twice), '');
  // An API error or a missing step list is not evidence.
  for (const input of [
    { message: 'Not Found' },
    { jobs: [{ name: 'cluster', conclusion: 'success' }] },
  ])
    assert.throws(() =>
      execFileSync(process.execPath, ['scripts/platform/rehearsed.mjs'], {
        input: JSON.stringify(input),
        stdio: 'pipe',
      }),
    );

  // Two runs for one head. The first starts without the label and skips the rehearsal. The owner
  // adds the label while it runs, which starts the second. Both finish successfully and both see
  // the live label, so eligibility alone would publish from either.
  const publishes = (jobs) =>
    run('eligible-preview', [pr]) === '18' && rehearsed(jobs) === 'rehearsed';
  assert.equal(publishes(attempt('skipped')), false);
  assert.equal(publishes(attempt('success')), true);

  const { gate } = parse(readFileSync('.github/workflows/private-preview.yml', 'utf8')).jobs;
  assert.deepEqual(gate.permissions, {
    actions: 'read',
    contents: 'read',
    'pull-requests': 'write',
  });
  const check = gate.steps.find((s) => s.id === 'check');
  assert.equal(check.env.RUN_ID, '${{ github.event.workflow_run.id }}');
  assert.equal(check.env.RUN_ATTEMPT, '${{ github.event.workflow_run.run_attempt }}');
  // The output that starts the build is written only after the evidence check.
  assert.match(
    check.run,
    /actions\/runs\/\$RUN_ID\/attempts\/\$RUN_ATTEMPT\/jobs[\s\S]*rehearsed\.mjs\)" != rehearsed \]\]; then[\s\S]*exit 0\n\s*fi\n\s*echo "number=\$number"/,
  );
  assert.equal(check.run.match(/number=\$number/g).length, 1);
  assert.match(check.run, /eligible-preview\.mjs/);
});
test('preview publishing separates head builds, AWS and label permissions', () => {
  const workflow = parse(readFileSync('.github/workflows/private-preview.yml', 'utf8'));
  assert.deepEqual(Object.keys(workflow.on), ['workflow_run']);
  const { gate, build, publish, activate } = workflow.jobs;
  assert.match(gate.if, /conclusion == 'success'/);
  assert.deepEqual(build.permissions, {});
  assert.doesNotMatch(JSON.stringify(build), /secrets\.|checkout@|id-token/);
  assert.deepEqual(publish.permissions, { contents: 'read', 'id-token': 'write' });
  assert.doesNotMatch(JSON.stringify(publish), /docker run|kubectl|pull-requests/);
  assert.match(JSON.stringify(activate), /eligible-preview/);
  assert.deepEqual(activate.needs, ['gate', 'publish', 'commit']);
  assert.deepEqual(activate.permissions, { contents: 'read', 'pull-requests': 'write' });
  const step = activate.steps.at(-1);
  assert.equal(step.env.PREVIEW_ZONE, '${{ vars.PREVIEW_ZONE }}');
  assert.match(step.run, /preview-ready[\s\S]*preview-comment\.mjs published/);
  assert.match(JSON.stringify(gate), /preview-comment\.mjs updating/);
  const retirement = parse(
    readFileSync('.github/workflows/retire-preview-comment.yml', 'utf8'),
  );
  assert.deepEqual(retirement.on, { pull_request: { types: ['closed', 'unlabeled'] } });
  const { retire } = retirement.jobs;
  assert.deepEqual(retire.permissions, activate.permissions);
  assert.deepEqual(retire.steps[0].with, { ref: 'main', 'persist-credentials': false });
  assert.match(retire.steps.at(-1).run, /preview-comment\.mjs retired/);
  const hash = createHash('sha256')
    .update(readFileSync('infra/local/emulator/Dockerfile'))
    .digest('hex');
  assert.ok(
    readFileSync('infra/preview/templates/pod.yaml', 'utf8').includes('preview-sqs-' + hash),
  );
});
test('no workflow or script builds an image from a Git address', () => {
  const sources = [
    ...readdirSync('.github/workflows').map((file) => '.github/workflows/' + file),
    'package.json',
  ];
  for (const file of sources)
    for (const line of readFileSync(file, 'utf8').split('\n'))
      if (/docker (buildx )?build/.test(line))
        assert.doesNotMatch(line, /:\/\/|\.git\b|#/, file);
  const { build } = parse(readFileSync('.github/workflows/private-preview.yml', 'utf8')).jobs;
  const step = build.steps[0];
  assert.equal(step.env.GIT_LFS_SKIP_SMUDGE, '1');
  assert.deepEqual(step.run.match(/docker build .*/g), [
    'docker build --platform linux/amd64 -t review:app .',
    'docker build --platform linux/amd64 --build-arg "PORTAL=$target" -f "$dir/apps/web/Dockerfile" -t "review:$target" "$dir"',
    'docker build --platform linux/amd64 -t review:app .',
    'docker build --platform linux/amd64 -f apps/web/Dockerfile -t review:web .',
  ]);
});

// The step runs against a local repository in place of GitHub, with a fake docker that records
// the commit and a file of the directory it is started in.
test(
  'the publisher builds both images from the tree of the exact head',
  { skip: process.platform === 'win32' },
  () => {
    const work = mkdtempSync(join(tmpdir(), 'careflow-preview-build-'));
    const git = (cwd, ...args) =>
      execFileSync(
        'git',
        ['-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=/dev/null', ...args],
        {
          cwd,
          encoding: 'utf8',
        },
      ).trim();
    const { build } = parse(readFileSync('.github/workflows/private-preview.yml', 'utf8')).jobs;
    try {
      const origin = join(work, 'origin');
      mkdirSync(origin);
      git(origin, 'init', '-q');
      git(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
      const commit = (content) => {
        writeFileSync(join(origin, 'marker'), content);
        git(origin, 'add', '-A');
        git(
          origin,
          '-c',
          'user.name=Lab',
          '-c',
          'user.email=lab@example.invalid',
          'commit',
          '-q',
          '-m',
          content,
        );
        return git(origin, 'rev-parse', 'HEAD');
      };
      for (const role of ['patient', 'clinician', 'support', 'room']) {
        const source = join(origin, 'apps', 'web', 'src', role);
        mkdirSync(source, { recursive: true });
        writeFileSync(join(source, 'main.tsx'), role);
      }
      const head = commit('head');
      commit('later');
      const bin = join(work, 'bin');
      mkdirSync(bin);
      writeFileSync(
        join(bin, 'docker'),
        '#!/bin/sh\necho "$* | $(git rev-parse HEAD) | $(cat marker)" >> "' +
          work +
          '/calls"\n',
      );
      chmodSync(join(bin, 'docker'), 0o755);
      const start = (revision, name, choice = 'both') => {
        const cwd = join(work, name);
        mkdirSync(cwd);
        return execFileSync(
          'bash',
          ['--noprofile', '--norc', '-eo', 'pipefail', '-c', build.steps[0].run],
          {
            cwd,
            stdio: 'pipe',
            env: {
              ...process.env,
              ...build.steps[0].env,
              PATH: bin + delimiter + process.env.PATH,
              REVISION: revision,
              BUILD_IMAGES: choice,
              RUNNER_TEMP: work,
              TMPDIR: work,
              GIT_CONFIG_COUNT: '1',
              GIT_CONFIG_KEY_0: 'url.file://' + origin + '.insteadOf',
              GIT_CONFIG_VALUE_0: 'https://github.com/GeekEast/nestjs-101.git',
            },
          },
        );
      };
      start(head, 'first');
      const suffix = ' | ' + head + ' | head';
      assert.deepEqual(readFileSync(join(work, 'calls'), 'utf8').trim().split('\n'), [
        'build --platform linux/amd64 -t review:app .' + suffix,
        'build --platform linux/amd64 -f apps/web/Dockerfile -t review:web .' + suffix,
        'save -o ' + work + '/review.tar review:app review:web' + suffix,
      ]);
      // A revision that the repository does not hold builds nothing.
      rmSync(join(work, 'calls'));
      start(head, 'docs', 'none');
      assert.ok(!existsSync(join(work, 'calls')));
      for (const [choice, image] of [
        ['api', 'app'],
        ['web', 'web'],
      ]) {
        start(head, choice, choice);
        const calls = readFileSync(join(work, 'calls'), 'utf8').trim().split('\n');
        assert.equal(calls.length, 2);
        assert.ok(calls[0].endsWith('review:' + image + ' .' + suffix));
        assert.equal(calls[1], 'save -o ' + work + '/review.tar review:' + image + suffix);
        rmSync(join(work, 'calls'));
      }
      start(head, 'split', 'split:patient,support');
      const calls = readFileSync(join(work, 'calls'), 'utf8').trim().split('\n');
      assert.equal(calls.length, 3);
      for (const [index, role] of ['patient', 'support'].entries()) {
        const image = calls[index].split(' | ')[0];
        assert.ok(image.includes('PORTAL=' + role));
        const dir = image.split(' ').at(-1);
        const actual = readdirSync(join(dir, 'apps/web/src')).sort();
        assert.deepEqual(actual, role === 'patient' ? ['patient', 'room'] : ['support']);
        assert.equal(readFileSync(join(dir, 'marker'), 'utf8'), 'head');
      }
      assert.equal(
        calls[2],
        'save -o ' + work + '/review.tar review:patient review:support' + suffix,
      );
      rmSync(join(work, 'calls'));
      assert.throws(() => start(head, 'invalid', 'split:patient,other'));
      assert.throws(() => start(head, 'unknown', ''));
      assert.throws(() => start('0'.repeat(40), 'missing'));
      assert.ok(!existsSync(join(work, 'calls')));
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  },
);

test('only the reviewed main chart can render a PR application in the limited namespace', () => {
  const [project, set] = parseAllDocuments(
    run('preview-set', {
      region: 'ap-southeast-2',
      repository: '123456789012.dkr.ecr.ap-southeast-2.amazonaws.com/careflow-sandbox',
    }),
  ).map((d) => d.toJS().spec);
  const [generator] = set.generators;
  assert.equal(generator.selector.matchLabels.author, 'GeekEast');
  assert.deepEqual(generator.pullRequest.github.labels, ['preview', 'preview-ready']);
  assert.deepEqual(
    project.namespaceResourceWhitelist.map((r) => r.kind),
    ['ConfigMap', 'Service', 'Deployment', 'NetworkPolicy'],
  );
  const app = set.template.spec;
  assert.deepEqual(project.destinations, [app.destination]);
  assert.equal(app.destination.namespace, 'careflow-previews');
  assert.deepEqual(
    app.sources.map((s) => s.path),
    ['infra/preview', 'infra/web'],
  );
  assert.equal(app.sources[1].helm.valuesObject.preview, true);
  for (const source of app.sources) {
    assert.equal(source.targetRevision, 'main');
    assert.equal(source.helm.valuesObject.revision, '{{ .head_sha }}');
  }
  assert.equal(set.syncPolicy.preserveResourcesOnDeletion, false);
});

test('the operator bootstrap joins one PR directory without parsing any shared JSON', () => {
  const sandbox = {
    region: 'ap-southeast-2',
    repository: '123456789012.dkr.ecr.ap-southeast-2.amazonaws.com/careflow-sandbox',
  };
  const render = (...args) =>
    parseAllDocuments(run('preview-set', sandbox, ...args)).map((doc) => doc.toJS().spec);
  const guide = readFileSync('docs/runbooks/private-previews.md', 'utf8');
  const bootstrap = guide.split('## Operator bootstrap')[1].split('\n## ')[0];
  assert.ok(
    bootstrap.includes('| node scripts/platform/preview-set.mjs --records | kubectl apply'),
    'the live ApplicationSet needs --records to consume selective releases',
  );
  const [original, legacy] = render();
  const [project, live] = render('--records');
  assert.deepEqual(project, original);
  const [pulls, records] = live.generators[0].matrix.generators;
  assert.deepEqual(pulls, legacy.generators[0]);
  assert.equal(records.git.repoURL, project.sourceRepos[0]);
  assert.equal(records.git.revision, 'preview-state');
  assert.equal(records.git.files, undefined);
  assert.deepEqual(records.git.directories, [{ path: 'rollouts/{{ .number }}/*/*/*' }]);
  assert.equal(
    live.template.metadata.annotations['careflow.dev/release-head'],
    '{{ index .path.segments 2 }}',
  );
  assert.deepEqual(live.syncPolicy, legacy.syncPolicy);
  assert.deepEqual(live.template.metadata.finalizers, legacy.template.metadata.finalizers);
  for (const [i, component] of ['api', 'web'].entries()) {
    const source = live.template.spec.sources[i];
    const before = legacy.template.spec.sources[i];
    assert.deepEqual(source, {
      ...before,
      helm: {
        valuesObject: {
          ...before.helm.valuesObject,
          revision: '{{ index .path.segments 2 }}',
          record: {
            number: '{{ index .path.segments 1 }}',
            digest: 'sha256:{{ index .path.segments ' + (component === 'api' ? 3 : 4) + ' }}',
          },
        },
      },
    });
  }
});

test(
  'each preview chart rejects invalid records without falling back to a head tag',
  { skip: spawnSync('helm', ['version', '--short']).error?.code === 'ENOENT' },
  () => {
    const repository = '123456789012.dkr.ecr.ap-southeast-2.amazonaws.com/careflow-sandbox';
    const digest = 'sha256:' + 'b'.repeat(64);
    for (const chart of ['preview', 'web']) {
      const render = (record) =>
        execFileSync('helm', ['template', 'test', 'infra/' + chart, '-f', '-'], {
          input: JSON.stringify({ repository, preview: true, number: '18', revision, record }),
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      const images = (record) =>
        parseAllDocuments(render(record))
          .map((doc) => doc.toJS())
          .find((resource) => resource?.kind === 'Deployment')
          .spec.template.spec.containers.map((c) => c.image);
      const tag = repository + ':preview' + (chart === 'web' ? '-web' : '') + '-18-' + revision;
      assert.ok(images().every((image) => image === tag));
      assert.ok(
        images({ number: '18', digest }).every((image) => image === repository + '@' + digest),
      );
      for (const invalid of [
        { number: '19', digest },
        { number: '18', digest: 'latest' },
        { number: '18', digest: '' },
        { number: '18' },
        {},
      ]) {
        assert.throws(() => render(invalid));
      }
    }
  },
);
