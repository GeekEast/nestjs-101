import { targets } from './dev-promotion.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { parse, parseAllDocuments } from 'yaml';

const read = (file) => readFileSync(file, 'utf8');
const delivery = parse(read('.github/workflows/publish-cloud.yml'));
const workflow = parse(read('.github/workflows/dev-terraform.yml'));
const path = 'infra/environments/dev/release.json';

function release(record) {
  assert.deepEqual(Object.keys(record).sort(), ['digest', 'revision']);
  assert.match(record.revision, /^[0-9a-f]{40}$/);
  assert.match(record.digest, /^sha256:[0-9a-f]{64}$/);
}

test('promotion only accepts immutable pins and no environment data', () => {
  const good = { revision: 'c'.repeat(40), digest: 'sha256:' + 'b'.repeat(64) };
  release(good);
  for (const invalid of [
    { revision: 'main' },
    { digest: 'latest' },
    { queueURL: 'https://example.invalid' },
  ])
    assert.throws(() => release({ ...good, ...invalid }));
  if (existsSync(path)) release(JSON.parse(read(path)));
});

test('Git file generator controls the pinned chart and image with a fixed destination', () => {
  const projectId = '123456789012';
  const config = {
    repository: projectId + '.dkr.ecr.ap-southeast-2.amazonaws.com/careflow-sandbox',
    queue:
      'https://sqs.ap-southeast-2.amazonaws.com/' + projectId + '/careflow-sandbox-activity',
    region: 'ap-southeast-2',
  };
  const render = (values) =>
    spawnSync(process.execPath, ['scripts/platform/release.mjs', '--gitops'], {
      input: JSON.stringify(values),
      encoding: 'utf8',
    });
  assert.notEqual(render({ ...config, region: 'us-east-1' }).status, 0);
  const [project, set] = parseAllDocuments(render(config).stdout).map((d) => d.toJS());
  assert.equal(project.kind, 'AppProject');
  assert.equal(set.kind, 'ApplicationSet');
  const git = set.spec.generators[0].git;
  assert.deepEqual(git.files, [{ path }]);
  assert.equal(git.revision, 'main');
  const { source, destination, syncPolicy } = set.spec.template.spec;
  assert.equal(set.spec.template.spec.project, project.metadata.name);
  assert.deepEqual(project.spec.sourceRepos, [git.repoURL]);
  assert.equal(git.repoURL, source.repoURL);
  assert.deepEqual(project.spec.destinations, [destination]);
  assert.equal(destination.namespace, 'careflow');
  assert.equal(source.targetRevision, '{{ .revision }}');
  assert.equal(source.helm.valuesObject.image, config.repository + '@{{ .digest }}');
  assert.deepEqual(syncPolicy.automated, { prune: false, selfHeal: true });
  assert.equal(set.spec.syncPolicy.preserveResourcesOnDeletion, true);
  assert.ok(
    !project.spec.namespaceResourceWhitelist.some((r) =>
      ['*', 'Secret', 'Role'].includes(r.kind),
    ),
  );
});

test('publication and promotion do not share write authority or trigger a release loop', () => {
  assert.deepEqual(delivery.on.push.branches, ['main']);
  assert.ok(
    delivery.on.push.paths.every(
      (p) => !p.startsWith('infra/environments') && !['**', 'infra/**'].includes(p),
    ),
  );
  const { publish } = delivery.jobs;
  const { propose, observe } = parse(read('.github/workflows/release-attempt.yml')).jobs;
  assert.equal(publish.permissions.contents, 'read');
  assert.equal(publish.permissions['id-token'], 'write');
  assert.equal(propose.permissions['id-token'], 'write');
  assert.equal(propose.needs, 'observe');
  for (const job of [propose, observe]) {
    assert.equal(job.environment, 'dev-promotion');
    const role = job.steps.filter((step) => step.with?.['role-to-assume']);
    assert.equal(role.length, 1);
    assert.ok(role[0].with['role-to-assume'].endsWith(':role/careflow-dev-release-reader'));
    assert.ok(!JSON.stringify(job).includes('kubectl'));
  }
  const proposal = propose.steps.find((s) => s.id === 'proposal');
  const files = proposal.with['add-paths'];
  assert.ok(
    files.includes(path) &&
      files.includes('infra/environments/dev/{0}-release.json') &&
      !files.includes('web-release'),
  );
  assert.equal(propose.steps.find((s) => s.env?.RELEASE).env.RELEASE, files);
  assert.equal(proposal.with.base, 'main');
  assert.ok(!JSON.stringify(delivery).includes('kubectl'));
});

test('Dev apply waits for approval and uses only the private saved plan', () => {
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.equal(workflow.on.workflow_dispatch.inputs.operation.default, 'plan');
  const { plan, apply } = workflow.jobs;
  assert.equal(plan.environment, 'dev-plan');
  assert.equal(apply.environment, 'dev-apply');
  assert.equal(apply.needs, 'plan');
  assert.match(apply.if, /inputs.operation == 'apply'/);
  assert.equal(workflow.concurrency['cancel-in-progress'], false);
  assert.ok(!JSON.stringify(workflow).includes('upload-artifact'));
  const script = read('scripts/platform/terraform-ci.sh');
  assert.match(script, /sha256sum -c --status/);
  assert.match(script, /tf apply .*\/private\/plan/);
  assert.doesNotMatch(script, /-auto-approve|tf destroy|environments\/prod/);
  assert.ok(workflow.jobs.apply.steps.some((step) => step.run?.includes('commits/main')));
});

test('a promoted revision belongs to the reviewed base history', () => {
  const base = process.env.CAREFLOW_PR_BASE;
  if (!base) return;
  assert.match(base, /^[0-9a-f]{40}$/);
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  for (const { file } of Object.values(targets)) {
    if (!existsSync(file)) {
      assert.equal(git('ls-tree', base, '--', file), '');
      continue;
    }
    const record = JSON.parse(read(file));
    release(record);
    git('merge-base', '--is-ancestor', record.revision, base);
  }
});
