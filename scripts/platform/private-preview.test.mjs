import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
const run = (script, input) =>
  execFileSync(process.execPath, ['scripts/platform/' + script + '.mjs'], {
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
  const name = cloud.jobs.offline.steps.find((s) => s.id === 'preview').name;
  const attempt = (conclusion, job = 'success') => ({
    jobs: [
      {
        name: 'offline',
        conclusion: job,
        steps: [
          { name: 'Select the checks this change needs', conclusion: 'success' },
          { name, conclusion },
        ],
      },
    ],
  });
  const rehearsed = (input) => run('rehearsed', input);
  assert.equal(rehearsed(attempt('success')), 'rehearsed');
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
    { jobs: [{ name: 'offline', conclusion: 'success' }] },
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
  assert.deepEqual(activate.needs, ['gate', 'publish']);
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
