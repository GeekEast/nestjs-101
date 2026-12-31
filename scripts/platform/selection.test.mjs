import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { parse } from 'yaml';
import { audit, checks, forced, report, rules, select } from '../ci/plan.mjs';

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
  ['infra/web/required-api.json', ['browser', 'cluster', 'bazel'], []],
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
    // The API image installs from this manifest.
    'test/package.json',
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

test('a file that a selected check reads from another workspace selects that check', () => {
  // apps/web/test/system.spec.mjs serves the OpenAPI document to the API reference page.
  const everywhere = ['browser', 'cluster', 'bazel'];
  assert.deepEqual(selected(select(['apps/api/openapi.json'])), everywhere);
  assert.deepEqual(
    selected(select(['apps/api/src/appointments/controller.ts', 'apps/api/openapi.json'])),
    everywhere,
  );
  assert.deepEqual(selected(select(['apps/api/src/appointments/controller.ts'])), [
    'cluster',
    'bazel',
  ]);
  // scripts/bazel/compare.mjs imports the asset manifest.
  assert.deepEqual(selected(select(['scripts/platform/web-assets.mjs'])), [
    'cluster',
    'terraform',
    'bazel',
  ]);
  assert.match(
    readFileSync('apps/web/test/system.spec.mjs', 'utf8'),
    /apps\/api\/openapi\.json/,
  );
  assert.match(readFileSync('scripts/bazel/compare.mjs', 'utf8'), /platform\/web-assets\.mjs/);
});

test('the preview label and the variable run every check, other labels do not', () => {
  const base = 'a'.repeat(40);
  assert.equal(forced({ base, labels: [] }), undefined);
  assert.equal(forced({ base, labels: null, variable: '' }), undefined);
  assert.equal(forced({ base, labels: ['documentation', 'preview-ready'] }), undefined);
  assert.match(forced({ base, labels: ['documentation', 'preview'] }), /preview label/);
  assert.match(forced({ base, labels: [], variable: 'true' }), /CAREFLOW_FULL_CI/);
  assert.match(forced({ labels: [] }), /not a pull request/);

  // The same documentation change, before and after the label.
  const run = (labels) => {
    const plan = select(['docs/labs.md'], forced({ base, labels }));
    return report(plan, base)
      .match(/\| (run|skip) \|/g)
      .join('');
  };
  assert.equal(run(['documentation']), '| skip |'.repeat(4));
  assert.equal(run(['documentation', 'preview']), '| run |'.repeat(4));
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

test('Bazel can compare the event base even after main advances beyond the merge parents', () => {
  const { jobs } = parse(readFileSync('.github/workflows/bazel.yml', 'utf8'));
  for (const job of [jobs.select, jobs.impact]) {
    const checkout = job.steps.find((s) => s.uses?.startsWith('actions/checkout@'));
    assert.equal(checkout.with['fetch-depth'], 0);
    assert.equal(checkout.with['persist-credentials'], false);
    for (const step of job.steps.filter((s) => s.run?.includes('scripts/ci/'))) {
      assert.equal(step.env.BASE, '${{ github.event.pull_request.base.sha }}');
    }
  }
});

test('workflows skip a selected check only on an explicit false', () => {
  const read = (name) => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'));
  const gate = (check) => 'steps.plan.outputs.' + check + " != 'false'";
  const planned = (job) => {
    const step = job.steps.find((s) => s.id === 'plan');
    assert.equal(step.run, 'node scripts/ci/plan.mjs >> "$GITHUB_STEP_SUMMARY"');
    // Every workflow gives the planner the same facts, so one label cannot select differently.
    assert.deepEqual(step.env, {
      BASE: '${{ github.event.pull_request.base.sha }}',
      LABELS: '${{ toJSON(github.event.pull_request.labels.*.name) }}',
      CAREFLOW_FULL_CI: '${{ vars.CAREFLOW_FULL_CI }}',
    });
    return job.steps.slice(job.steps.indexOf(step) + 1);
  };
  // A label added without a commit and a commit pushed with the label both start every workflow.
  for (const name of ['verify', 'cloud', 'bazel']) {
    const { types } = read(name).on.pull_request;
    for (const type of ['opened', 'synchronize', 'reopened', 'labeled'])
      assert.ok(types.includes(type), name + ' ' + type);
  }

  const verify = planned(read('verify').jobs.verify);
  assert.equal(verify.find((s) => s.run?.includes('pnpm test:ui')).if, gate('browser'));
  // Everything else in the job runs for every change.
  for (const step of verify.filter((s) => s.if?.includes('steps.plan')))
    assert.match(step.name, /gallery/);

  const cloud = read('cloud');
  assert.deepEqual(cloud.on.push.branches, ['main']);
  const offline = cloud.jobs.cluster;
  assert.equal(offline.needs, undefined);
  assert.equal(cloud.jobs.terraform.needs, undefined);
  assert.deepEqual(cloud.jobs.offline.needs, ['cluster', 'terraform']);
  assert.equal(cloud.jobs.offline.if, 'always()');
  assert.equal(offline.outputs.rehearsal, '${{ steps.preview.outcome }}');
  assert.equal(offline.steps[0].with['fetch-depth'], 2);
  const steps = planned(offline);
  // The secret scan is never selected and its failure fails the required job.
  const scan = offline.steps.find(
    (s) => s.run === 'node scripts/platform/security.mjs secrets',
  );
  assert.deepEqual(Object.keys(scan), ['name', 'run']);
  assert.equal(
    planned(cloud.jobs.terraform).find((s) => s.name?.startsWith('Validate AWS plans')).if,
    gate('terraform'),
  );
  const preview = steps.find((s) => s.id === 'preview');
  assert.equal(preview.if, gate('cluster'));
  assert.match(preview.run, /api_image[\s\S]*web_image[\s\S]*kind.mjs preview --built/);
  const scanImage = steps.find((s) => s.run === 'node scripts/platform/security.mjs');
  assert.equal(scanImage.if, gate('cluster'));
  assert.ok(steps.indexOf(scanImage) > steps.indexOf(preview));
  assert.ok(!steps.some((s) => s.run?.includes('pnpm cloud:security')));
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

// A fake docker and helm record their arguments. The fake helm renders only the synced secrets
// that the script counts. Node.js cannot start a script as `docker` on Windows.
function scanner(status, check) {
  const bin = mkdtempSync(join(tmpdir(), 'careflow-scan-test-'));
  const log = join(bin, 'calls');
  const synced =
    '[ "$3" = infra/observe ] && for role in api relay worker migrate grafana; do printf -- ' +
    "'---\\napiVersion: external-secrets.io/v1\\nkind: ExternalSecret\\nspec:\\n  target:\\n" +
    '    name: careflow-%s-synced\\n  dataFrom:\\n    - extract:\\n' +
    "        key: /careflow/dev/%s\\n' $role $role; done\n";
  for (const [tool, body] of [
    ['docker', 'cat > /dev/null\n'],
    ['helm', synced],
  ]) {
    writeFileSync(
      join(bin, tool),
      '#!/bin/sh\necho "' + tool + ' $*" >> "' + log + '"\n' + body + 'exit ' + status + '\n',
    );
    chmodSync(join(bin, tool), 0o755);
  }
  const scan = (...mode) =>
    execFileSync(process.execPath, ['scripts/platform/security.mjs', ...mode], {
      env: { ...process.env, PATH: bin + delimiter + process.env.PATH },
      stdio: 'pipe',
    });
  try {
    check(scan, () => readFileSync(log, 'utf8').trim().split('\n'));
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
}

test(
  'the secret scan runs alone, offline and redacted, and its failure fails the step',
  { skip: process.platform === 'win32' },
  () => {
    scanner(0, (scan, calls) => {
      scan('secrets');
      assert.equal(calls().length, 1);
      assert.match(
        calls()[0],
        /^docker run --rm -i --network none -v \S+:\/source:ro zricethezav\/gitleaks:\S+@sha256:[0-9a-f]{64} dir --redact --no-banner \/source$/,
      );
      assert.throws(() => scan('images'), /Unknown mode images/);
    });
    scanner(1, (scan) => assert.throws(() => scan('secrets')));
  },
);

test(
  'rendered Kubernetes objects are validated offline against tracked schemas',
  { skip: process.platform === 'win32' },
  () =>
    scanner(0, (scan, calls) => {
      scan();
      const call = calls().find((line) => line.includes('kubeconform'));
      const [, version, schemas] = call.match(
        /^docker run --rm -i --network none -v \S+:\/source:ro ghcr\.io\/yannh\/kubeconform:\S+@sha256:[0-9a-f]{64} -strict -summary -kubernetes-version (\S+) -schema-location \/source\/(\S+)\/\{\{\.NormalizedKubernetesVersion\}\}-standalone\{\{\.StrictSuffix\}\}\/\{\{\.ResourceKind\}\}\{\{\.KindSuffix\}\}\.json -$/,
      );
      const tracked = execFileSync(
        'git',
        ['ls-files', schemas + '/v' + version + '-standalone-strict'],
        { encoding: 'utf8' },
      );
      assert.match(tracked, /\/deployment-apps-v1\.json\n/);
    }),
);
