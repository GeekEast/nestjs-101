// Run only through kind.mjs. Both the PR API and the Git remote live on the kind network.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { URL } from 'node:url';
import { parseAllDocuments } from 'yaml';
import { until } from './drills.mjs';
import { initLabRepo, install, serveLabRepo } from './gitops.mjs';
import { file, gitStore, publish as writeRelease } from './preview-record.mjs';
import { verifyRollout } from './pr-demo.mjs';

const namespace = 'careflow-previews';
const app = 'careflow-pr-18';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

// Give the kind node the real image digests under the synthetic repository name.
// No login, push, host registry or cloud credentials.
function images({ name, run, read }, repository, tags) {
  const node = name + '-control-plane';
  const ctr = (...args) => docker('exec', node, 'ctr', '-n', 'k8s.io', 'images', ...args);
  for (const component of ['api', 'web']) {
    const base = component === 'api' ? 'careflow:preflight' : 'careflow-web:preflight';
    const tag = name + ':' + component;
    run(
      'docker',
      ['build', '-q', '-t', tag, '-'],
      'FROM ' + base + '\nLABEL rehearsal=upgrade\n',
    );
    tags.push(tag);
  }
  run('kind', [
    'load',
    'docker-image',
    'careflow:preflight',
    'careflow-web:preflight',
    'careflow-aws:local',
    ...tags,
    '--name',
    name,
  ]);
  const list = ctr('list')
    .split('\n')
    .map((line) => line.split(/\s+/));
  const alias = (tag, suffix) => {
    const ref = 'docker.io/library/' + tag;
    const digest = list.find((fields) => fields[0] === ref)?.[2];
    assert.match(digest, /^sha256:[0-9a-f]{64}$/);
    const target = repository + (suffix ?? '@' + digest);
    ctr('tag', ref, target);
    docker('exec', node, 'crictl', 'inspecti', target);
    return digest;
  };
  const emulator = read('infra/preview/templates/pod.yaml').match(/:preview-sqs-[a-f0-9]{64}/);
  assert.ok(emulator);
  alias('careflow-aws:local', emulator[0]);
  return ['careflow:preflight', 'careflow-web:preflight', ...tags].map((tag) => alias(tag));
}

function fixture(work, server) {
  const { repo, git } = initLabRepo(work);
  for (const chart of ['infra/preview', 'infra/web'])
    cpSync(chart, join(repo, chart), { recursive: true });
  git('add', 'infra');
  git('commit', '-qm', 'Reviewed charts');
  git('switch', '--orphan', 'preview-state');
  mkdirSync(join(repo, 'previews'));
  const damage = '{"release":[';
  writeFileSync(join(repo, file(19)), damage);
  git('add', 'previews');
  git('commit', '-qm', 'Damaged record without a previous deployment');
  git('switch', 'main');
  const writer = join(work, 'writer');
  mkdirSync(writer);
  const store = gitStore(join(repo, '.git'), writer);
  const publish = (release) =>
    assert.equal(
      writeRelease(store, { release }, () => release.head),
      'written',
    );
  const pulls = (...numbers) =>
    writeFileSync(
      join(repo, '.git/pulls.json'),
      JSON.stringify(
        numbers.map((number) => ({
          number,
          state: 'open',
          title: 'Rehearsal',
          user: { login: number === 20 ? 'someone-else' : 'GeekEast' },
          head: { ref: 'test-' + number, sha: 'f'.repeat(40) },
          base: { ref: number === 21 ? 'next' : 'main' },
          labels:
            number === 22
              ? [{ name: 'preview' }]
              : [{ name: 'preview' }, { name: 'preview-ready' }],
        })),
      ),
    );
  pulls(18, 19, 20, 21, 22);
  return {
    url: serveLabRepo(repo, server),
    pulls,
    publish,
    corrupt() {
      git('switch', 'preview-state');
      writeFileSync(join(repo, file(19)), damage);
      git('add', 'previews');
      git('commit', '-qm', 'Truncate PR 19 after a successful publication');
      git('switch', 'main');
    },
    damaged: () => git('show', 'preview-state:' + file(19)) === damage,
  };
}

function configure({ kube }, sandbox, url) {
  const rendered = execFileSync(
    process.execPath,
    ['scripts/platform/preview-set.mjs', '--records'],
    { input: JSON.stringify(sandbox), encoding: 'utf8' },
  );
  const [project, set] = parseAllDocuments(rendered).map((doc) => doc.toJS());
  const [pr, state] = set.spec.generators[0].matrix.generators;
  pr.pullRequest.github.api = new URL('/api/v3/', url).href;
  pr.pullRequest.requeueAfterSeconds = 5;
  state.git.repoURL = url;
  state.git.requeueAfterSeconds = 5;
  project.spec.sourceRepos = [url];
  for (const source of set.spec.template.spec.sources) source.repoURL = url;
  kube(['create', 'namespace', namespace]);
  for (const resource of [project, set]) kube(['apply', '-f', '-'], JSON.stringify(resource));
}

export async function rehearse(lab, sandbox) {
  const { name, work } = lab;
  const server = name + '-git',
    tags = [];
  await install(lab);
  try {
    const digests = images(lab, sandbox.repository, tags);
    assert.equal(new Set(digests).size, 4);
    const git = fixture(work, server);
    configure(lab, sandbox, git.url);
    await exercise(lab, git, digests);
  } finally {
    try {
      docker('rm', '-f', server);
    } finally {
      if (tags.length) docker('image', 'rm', ...tags);
    }
  }
}

async function exercise({ kube, get, read }, git, [apiBefore, webBefore, apiAfter, webAfter]) {
  const argo = (...args) => get('-n', 'argocd', ...args);
  const preview = (...args) => get('-n', namespace, ...args);
  const set = 'applicationset/' + namespace;
  const refresh = () =>
    argo('annotate', set, 'argocd.argoproj.io/application-set-refresh=true', '--overwrite');
  const applications = () => argo('get', 'applications', '-o', 'name');
  const conditions = () => JSON.parse(argo('get', set, '-o', 'json')).status?.conditions ?? [];
  const sha = (n) => String(n).repeat(40);
  const entry = (revision, digest) => ({
    revision: sha(revision),
    fingerprint: digest.slice(7),
    digest,
  });
  const ids = (name) => {
    const pods = JSON.parse(
      preview('get', 'pods', '-l', 'app in (' + name + ',' + name + '-web)', '-o', 'json'),
    ).items;
    if (
      pods.length !== 2 ||
      !pods.every(
        (p) =>
          !p.metadata.deletionTimestamp &&
          p.status.conditions?.some((c) => c.type === 'Ready' && c.status === 'True'),
      )
    )
      return;
    return [name, name + '-web'].map(
      (label) => pods.find((p) => p.metadata.labels.app === label).metadata.uid,
    );
  };
  const publish = async (n, api, web, number = 18) => {
    const name = 'careflow-pr-' + number;
    const head = sha(n);
    git.publish({ number, head, api, web });
    refresh();
    await until(
      'Synced PR ' + number + ' record ' + n,
      () => {
        const raw = argo('get', 'application/' + name, '--ignore-not-found', '-o', 'json');
        if (!raw) return false;
        const { metadata, status } = JSON.parse(raw);
        if (
          metadata.annotations['careflow.dev/release-head'] !== head ||
          status?.sync?.status !== 'Synced' ||
          status.health?.status !== 'Healthy'
        )
          return false;
        const deployments = JSON.parse(preview('get', 'deploy', '-o', 'json')).items.filter(
          (d) => [name, name + '-web'].includes(d.metadata.name),
        );
        return (
          deployments.length === 2 &&
          deployments.every((d) => {
            const digest = d.metadata.name === name ? api.digest : web.digest;
            return (
              d.spec.template.spec.containers.every((c) => c.image.endsWith('@' + digest)) &&
              d.status.observedGeneration === d.metadata.generation &&
              d.status.updatedReplicas === 1 &&
              d.status.readyReplicas === 1
            );
          }) &&
          ids(name)
        );
      },
      240,
    );
    verifyRollout(
      String(number),
      head,
      JSON.parse(argo('get', 'application/' + name, '-o', 'json')),
      JSON.parse(
        preview('get', 'pods', '-l', 'app in (' + name + ',' + name + '-web)', '-o', 'json'),
      ).items,
      { number, head, api, web },
    );
    return ids(name);
  };
  const api = entry(1, apiBefore),
    web = entry(1, webBefore),
    next = entry(3, webAfter);
  for (const number of [20, 21, 22]) git.publish({ number, head: sha(1), api, web });
  refresh();
  await until(
    'Ineligible PRs, a missing record and damaged JSON alone create no Application',
    () =>
      conditions().some((c) => c.type === 'ResourcesUpToDate' && c.status === 'True') &&
      !applications(),
  );
  const initial = await publish(1, api, web);
  assert.equal(applications(), 'application.argoproj.io/' + app);
  const session = (phase) =>
    kube(
      [
        '-n',
        namespace,
        'exec',
        '-i',
        'deploy/' + app,
        '-c',
        'api',
        '--',
        'node',
        '--input-type=module',
        '-',
        phase,
      ],
      read('scripts/platform/preview-session-probe.mjs'),
    );
  session('start');
  const other = 'careflow-pr-19';
  const held = await publish(1, api, web, 19);
  git.corrupt();
  refresh();
  const isolated = () => {
    assert.ok(git.damaged());
    assert.deepEqual(ids(other), held);
    assert.ok(conditions().some((c) => c.type === 'ErrorOccurred' && c.status === 'False'));
  };
  assert.deepEqual(await publish(2, api, web), initial);
  session('retained');
  isolated();
  const changed = await publish(3, api, next);
  assert.equal(changed[0], initial[0]);
  assert.notEqual(changed[1], initial[1]);
  session('retained');
  isolated();
  const replaced = await publish(4, entry(4, apiAfter), next);
  assert.notEqual(replaced[0], changed[0]);
  assert.equal(replaced[1], changed[1]);
  session('reset');
  isolated();
  const both = await publish(5, api, web);
  assert.notEqual(both[0], replaced[0]);
  assert.notEqual(both[1], replaced[1]);
  isolated();
  const gone = (name) =>
    !applications().includes('/' + name) &&
    !preview('get', 'deploy,svc,networkpolicy,cm,rs,pod', '-o', 'name').includes(name);
  git.pulls(19);
  refresh();
  await until('PR 18 cleans up while PR 19 stays open with a corrupt record', () => gone(app));
  isolated();
  const repaired = await publish(6, api, next, 19);
  assert.equal(repaired[0], held[0]);
  assert.notEqual(repaired[1], held[1]);
  assert.ok(!git.damaged());
  git.pulls();
  refresh();
  await until(
    'The repaired PR also cleans up with its record still present',
    () => !applications() && gone(other),
  );
}
