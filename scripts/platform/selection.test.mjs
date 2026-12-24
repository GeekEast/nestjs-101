import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { audit, checks, report, rules, select } from '../ci/plan.mjs';

const api = '//apps/api';
const apiTests = ['//apps/api:domain_test', '//apps/api:http_test', '//apps/api:openapi_test'];
const web = ['//apps/web', '//apps/web:web_copy_srcs_to_bin', '//apps/web:web_js_info_files'];
const webTypes = ['//apps/web:types', '//apps/web:types_typecheck_test'];
const stories = ['//packages/ui:stories', '//packages/ui:stories_typecheck_test'];
const ui = ['//packages/ui', '//packages/ui:pkg_files'];
const client = ['//packages/api-client', '//packages/api-client:browser_test'];
const everything = [api, ...apiTests, ...web, ...webTypes, ...ui, ...stories, ...client];

// One file per kind of change, the checks it must select, and the Bazel targets that
// target-determinator 0.34.1 reported for that change at 815ede9.
const changes = [
  ['docs/labs.md', [], []],
  ['infra/chart/values.yaml', ['cluster', 'terraform'], []],
  ['apps/web/src/style.css', ['browser', 'cluster', 'bazel'], web],
  ['apps/api/src/availability.ts', ['cluster', 'bazel'], [api, ...apiTests]],
  [
    'packages/ui/src/display.tsx',
    ['browser', 'cluster', 'bazel'],
    [...web, ...webTypes, ...ui],
  ],
  [
    'packages/contracts/src/index.ts',
    ['cluster', 'bazel'],
    [api, ...apiTests, '//packages/contracts'],
  ],
  ['packages/ui/stories/Button.stories.tsx', ['browser', 'bazel'], stories],
  ['tsconfig.base.json', ['browser', 'cluster', 'bazel'], everything],
  ['pnpm-lock.yaml', ['browser', 'cluster', 'bazel'], []],
];

const selected = (plan) => Object.keys(checks).filter((check) => plan.needed[check].length);

test('each kind of change selects its checks and covers what the build graph reported', () => {
  for (const [file, expected, labels] of changes) {
    const plan = select([file]);
    assert.equal(plan.full, undefined, file);
    assert.deepEqual(selected(plan), expected, file);
    assert.deepEqual(audit(plan, labels), [], file);
  }
  const mixed = select([
    'docs/labs.md',
    'apps/api/src/availability.ts',
    'infra/chart/values.yaml',
  ]);
  assert.deepEqual(selected(mixed), ['cluster', 'terraform', 'bazel']);
});

test('a file without a rule runs every check', () => {
  for (const file of [
    'MODULE.bazel',
    '.bazelrc',
    'package.json',
    'pnpm-workspace.yaml',
    '.github/workflows/cloud.yml',
    'scripts/ci/plan.mjs',
    'compose.yaml',
    'apps/mobile/src/main.ts',
  ]) {
    const plan = select(['docs/labs.md', file]);
    assert.match(plan.full, new RegExp('no rule covers `' + file.replaceAll('.', '\\.')), file);
    assert.ok(!report(plan, 'a'.repeat(40)).includes('| skip |'), file);
  }
  assert.equal(
    select(['docs/labs.md'], 'this is not a pull request').full.includes('not a'),
    true,
  );
});

test('the audit reports a dependency that the path rules do not know', () => {
  // The Web bundle does not import the contracts today. If it did, this change would need a browser.
  const plan = select(['packages/contracts/src/index.ts']);
  assert.deepEqual(audit(plan, [api, '//apps/web:web']), [
    checks.browser + ' would be skipped, yet `//apps/web:web` changed',
  ]);
  assert.match(audit(select(['docs/labs.md']), [api])[0], /^kind preview/);
  assert.deepEqual(audit(select(['docs/labs.md']), ['//apps/api:node_modules/zod']), [
    checks.bazel + ' would be skipped, yet `//apps/api:node_modules/zod` changed',
  ]);
});

test('every rule still matches a tracked file and every workspace has a rule', () => {
  const files = execFileSync('git', ['ls-files']).toString().split('\n').filter(Boolean);
  for (const [pattern] of rules)
    assert.ok(
      files.some((f) => pattern.test(f)),
      String(pattern),
    );
  for (const file of files.filter((f) => /^(apps|packages)\//.test(f)))
    assert.equal(select([file]).full, undefined, file);
});

test('the report names the decision and the files behind it', () => {
  const text = report(select(['apps/api/src/main.ts', 'docs/labs.md']), 'abcdef0123');
  assert.match(text, /Compared with `abcdef0`/);
  assert.match(
    text,
    /\| kind preview rehearsal and image checks \| run \| `apps\/api\/src\/main\.ts` \|/,
  );
  assert.match(text, /\| Terraform mock plans \| skip \| none \|/);
});

test('workflows skip a selected check only on an explicit false', () => {
  const read = (name) => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'));
  const gate = (check) => 'steps.plan.outputs.' + check + " != 'false'";
  const planned = (job) => {
    const step = job.steps.find((s) => s.id === 'plan');
    assert.equal(step.run, 'node scripts/ci/plan.mjs >> "$GITHUB_STEP_SUMMARY"');
    assert.equal(step.env.BASE, '${{ github.event.pull_request.base.sha }}');
    assert.match(step.env.FULL_REASON, /vars\.CAREFLOW_FULL_CI == 'true'/);
    return job.steps.slice(job.steps.indexOf(step) + 1);
  };

  const verify = planned(read('verify').jobs.verify);
  assert.equal(verify.find((s) => s.run?.includes('pnpm test:ui')).if, gate('browser'));
  // Everything else in the job runs for every change.
  for (const step of verify.filter((s) => s.if?.includes('steps.plan')))
    assert.match(step.name, /gallery/);

  const cloud = read('cloud');
  assert.deepEqual(cloud.on.push.branches, ['main']);
  const offline = cloud.jobs.offline;
  assert.equal(offline.steps[0].with['fetch-depth'], 2);
  const steps = planned(offline);
  // The private preview publisher trusts a successful run of this workflow.
  assert.match(
    offline.steps.find((s) => s.id === 'plan').env.FULL_REASON,
    /contains\(github\.event\.pull_request\.labels\.\*\.name, 'preview'\)/,
  );
  assert.equal(
    steps.find((s) => s.name?.startsWith('Validate AWS plans')).if,
    gate('terraform'),
  );
  for (const run of ['pnpm cloud:preview', 'pnpm cloud:security'])
    assert.equal(steps.find((s) => s.run === run).if, gate('cluster'));
  for (const step of steps.filter((s) => s.if?.includes('steps.plan')))
    assert.ok(step.if.endsWith("!= 'false'"), step.if);

  const bazel = read('bazel').jobs;
  planned(bazel.select);
  assert.equal(bazel.select.outputs.bazel, '${{ steps.plan.outputs.bazel }}');
  assert.equal(bazel.bazel.if, "${{ !cancelled() && needs.select.outputs.bazel != 'false' }}");
  assert.equal(
    bazel.impact.steps.at(-1).run,
    'node scripts/ci/plan.mjs --graph >> "$GITHUB_STEP_SUMMARY"',
  );
});
