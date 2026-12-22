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
