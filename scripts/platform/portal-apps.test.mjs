import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parse, parseAllDocuments } from 'yaml';
import { portals, publisher, splitComponents, snapshot } from '../ci/components.mjs';
import { affected, selectPortals } from '../ci/dev-portals.mjs';
import { file, marker, serialize } from './preview-record.mjs';
import { fingerprints, plan, selection, deliver, tag } from './preview-selective.mjs';
import { architecture, pins } from './dev-state.mjs';
import { lookup } from './publish.mjs';

const read = (path) => readFileSync(path, 'utf8');
const api = 'api';
const names = [api, ...portals];
const revision = 'a'.repeat(40);
const head = 'b'.repeat(40);
const digest = (n) => 'sha256:' + String(n).repeat(64);
const region = 'ap-southeast-2';
const repository = '123456789012.dkr.ecr.ap-southeast-2.amazonaws.com/careflow-sandbox';
const queue = 'https://sqs.ap-southeast-2.amazonaws.com/123456789012/careflow-sandbox-activity';
const render = (script, ...args) =>
  parseAllDocuments(
    execFileSync(process.execPath, ['scripts/platform/' + script + '.mjs', ...args], {
      input: JSON.stringify({ repository, queue, region }),
      encoding: 'utf8',
    }),
  ).map((d) => d.toJS());

test('a targeted Dev dispatch can only promote the chosen standalone', () => {
  const workflow = parse(read('.github/workflows/publish-web.yml'));
  const input = workflow.on.workflow_dispatch.inputs.portal;
  assert.deepEqual(input.options, ['all', ...portals]);
  assert.equal(input.default, 'all');
  assert.equal(
    workflow.jobs.select.steps.find((s) => s.id === 'select').env.REQUESTED_PORTAL,
    '${{ inputs.portal }}',
  );
  for (const portal of portals) assert.deepEqual(selectPortals(portal), [portal]);
  assert.deepEqual(selectPortals('all'), portals);
  assert.deepEqual(selectPortals(''), portals);
  for (const unexpected of ['api', 'web', 'patient,clinician', '*'])
    assert.throws(() => selectPortals(unexpected), /Unknown Dev portal/);
});

test('Dev and Preview select the same standalones and never leave an uncovered shared input', () => {
  const hashes = (path) => {
    const entries = [
      '.dockerignore',
      'Dockerfile',
      'apps/web/Dockerfile.dockerignore',
      'apps/web/Dockerfile',
      publisher,
      ...(path ? [path] : []),
    ].map((path) => ({ path, mode: '100644', blob: path }));
    const inputs = snapshot(head, () => entries, read, undefined, splitComponents);
    for (const name of names) assert.ok(inputs[name].fingerprint, inputs[name].error);
    return fingerprints(inputs);
  };
  assert.deepEqual(
    affected([
      'docs/architecture.md',
      'apps/api/src/main.ts',
      'apps/web/src/support/workspace.tsx',
    ]),
    ['support'],
  );
  assert.deepEqual(affected(['apps/web/Dockerfile']), portals);
  assert.deepEqual(affected(['infra/web/templates/web.yaml']), portals);
  assert.deepEqual(affected(['infra/web/required-api.json']), portals);
  const before = hashes();
  assert.equal(new Set(Object.values(before)).size, 4);
  for (const [path, expected] of [
    ...portals.map((name) => ['apps/web/src/' + name + '/main.tsx', [name]]),
    ['apps/web/src/main.tsx', []],
    ['apps/web/src/room/view.tsx', ['patient', 'clinician']],
    ['apps/web/src/portal-core/portal.tsx', portals],
    ['apps/web/src/workspace-header.tsx', portals],
    ['apps/web/src/design/schedule.ts', portals],
    ['packages/ui/src/controls.tsx', portals],
    ['packages/api-client/src/index.ts', portals],
    ['apps/web/nginx.conf', portals],
  ]) {
    const after = hashes(path);
    assert.equal(before.api, after.api, path);
    assert.deepEqual(
      portals.filter((name) => after[name] !== before[name]),
      expected,
      path,
    );
    assert.deepEqual(affected([path]), expected, path);
  }
});

test('every subset publishes atomically and retains the API and untouched portal digests', () => {
  const hashes = Object.fromEntries(names.map((k, i) => [k, String(i + 1).repeat(64)]));
  const registry = new Map([['preview-sqs-test', digest(9)]]);
  const get = (k) => registry.get(k);
  const initial = plan(new Map(), 18, revision, hashes, get);
  const { release } = deliver(initial, 'test', get, (key) =>
    registry.set(key, digest(registry.size)),
  );
  const state = new Map([
    [file(18), serialize({ release })],
    [marker(release), ''],
  ]);
  assert.throws(() => serialize({ release: { ...release, web: release.patient } }));
  const broken = { ...release };
  delete broken.support;
  assert.throws(() => serialize({ release: broken }));
  for (let mask = 0; mask < 16; mask++) {
    const changed = names.filter((_, i) => mask & (1 << i));
    const next = { ...hashes };
    for (const k of changed) next[k] = 'f'.repeat(64);
    const choice = plan(state, 18, head, next, get);
    assert.equal(selection(choice), changed.length ? 'split:' + changed.join(',') : 'none');
    const pushed = [];
    const images = new Map(registry);
    const { release: updated } = deliver(
      choice,
      'test',
      (k) => images.get(k),
      (key, name) => {
        pushed.push(name);
        images.set(key, digest(8));
      },
    );
    assert.deepEqual(
      pushed,
      changed.map((name) => (name === 'api' ? 'review:app' : 'review:' + name)),
    );
    assert.equal(updated.head, head);
    for (const name of names) {
      assert.equal(updated[name].revision, changed.includes(name) ? head : revision);
      assert.ok(tag(999999999, name, updated[name]).length <= 128);
    }
    if (changed.length) assert.throws(() => deliver(choice, 'test', get, () => {}));
  }
});

test('the documented split Preview render selects the four sources in release marker order', () => {
  const guide = read('docs/runbooks/portal-apps.md')
    .replaceAll('\r\n', '\n')
    .split('## Preview cutover after approval')[1]
    .split('\n## ')[0];
  const shell = [...guide.matchAll(/^```sh\n([\s\S]*?)^```$/gm)]
    .map(([, block]) => block.replace(/\\\n[ \t]*/g, ' '))
    .join('\n');
  // Inspect the documented options. Never execute commands from Markdown.
  const options = [
    ...shell.matchAll(/\bnode scripts\/platform\/preview-set\.mjs\b([^\n]*)/g),
  ].map(([, args]) => args.trim());
  assert.deepEqual(options, ['--portals']);
  assert.match(
    shell,
    /^helm template preview-edge infra\/preview-edge .*--set splitPortals=true$/m,
  );
  for (const flag of ['CAREFLOW_SELECTIVE_PREVIEWS', 'CAREFLOW_SPLIT_PREVIEW']) {
    assert.ok(shell.includes('gh variable set ' + flag + ' --body true'));
    assert.ok(read(publisher).includes('vars.' + flag));
  }
  const [, app] = render('preview-set', options[0]);
  const { sources } = app.spec.template.spec;
  assert.deepEqual(
    sources.map((s) => s.helm.valuesObject.portal ?? 'api'),
    names,
  );
  assert.equal(
    app.spec.generators[0].matrix.generators[1].git.directories[0].path,
    'rollouts/{{ .number }}/*/*/*/*/*',
  );
  sources.forEach(({ helm: { valuesObject: v } }, i) => {
    assert.equal(v.record.digest, 'sha256:{{ index .path.segments ' + (3 + i) + ' }}');
    assert.equal(v.preview, i ? true : undefined);
  });
  assert.equal(render('preview-set', '--records')[1].spec.template.spec.sources.length, 2);
});

test('Dev keeps exact independent pins and a dedicated private host per portal', async () => {
  const routes = parseAllDocuments(read('infra/tailscale/ingress/services.yaml'))
    .map((doc) => doc.toJS())
    .filter((r) =>
      ['careflow-dev-web', 'careflow-dev-clinician', 'careflow-dev-support'].includes(
        r.metadata.name,
      ),
    );
  assert.deepEqual(
    routes.map((r) => r.spec.defaultBackend.service.name),
    ['careflow-patient', 'careflow-clinician', 'careflow-support'],
  );
  assert.deepEqual(
    routes.map((r) => r.metadata.name),
    ['careflow-dev-web', 'careflow-dev-clinician', 'careflow-dev-support'],
  );
  for (const role of portals) {
    const [, app] = render('release', '--gitops', '--' + role);
    assert.equal(app.metadata.name, 'careflow-' + role);
    assert.equal(
      app.spec.generators[0].git.files[0].path,
      'infra/environments/dev/' + role + '-release.json',
    );
    assert.equal(app.spec.template.spec.source.helm.valuesObject.portal, role);
    lookup(
      repository,
      region,
      head,
      (_, args) => {
        assert.ok(args.includes('imageTag=' + role + '-' + head));
        return { status: 0, stdout: digest(1) };
      },
      role + '-',
    );
  }
  const keys = Object.keys(architecture().releases);
  assert.deepEqual(keys, names);
  const state = await pins(async (_, args) => {
    if (args.at(-1).endsWith('commits/main')) return JSON.stringify({ sha: head });
    assert.ok(args.at(-1).endsWith('?ref=' + head));
    return JSON.stringify({
      content: Buffer.from(JSON.stringify({ revision, digest: digest(2) })).toString('base64'),
    });
  }, keys);
  assert.deepEqual(Object.keys(state.release), names);
  const workflow = parse(read('.github/workflows/publish-web.yml'));
  assert.deepEqual(Object.keys(workflow.jobs), ['select', 'portals']);
  assert.doesNotMatch(JSON.stringify(workflow), /SPLIT_DEV/);
  assert.doesNotMatch(
    read('.github/workflows/publish-cloud.yml'),
    /inputs\.web|web-release|promote-web|:web_image/,
  );
  assert.equal(workflow.jobs.portals.strategy['max-parallel'], 1);
});
