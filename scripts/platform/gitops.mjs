import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { until } from './drills.mjs';

const cli = (tool, ...args) =>
  execFileSync(tool, args, { encoding: 'utf8', maxBuffer: 12 * 1024 * 1024 }).trim();
const docker = (...args) => cli('docker', ...args);
const ip = (name) =>
  docker('inspect', '-f', '{{.NetworkSettings.Networks.kind.IPAddress}}', name);

export async function install({ kube, get }) {
  const manifest = cli(process.execPath, 'scripts/platform/argo-core.mjs');
  kube(['create', 'namespace', 'argocd']);
  kube(['apply', '--server-side', '-n', 'argocd', '-f', '-'], manifest);
  // Include the Core CRDs in validation without installing Dev credentials or an ingress.
  // The first CRD watch event may have null conditions. Some kubectl clients
  // treat that as an accessor error instead of continuing to wait.
  await until(
    'Argo CRDs established',
    () =>
      get(
        'get',
        'crd',
        'appprojects.argoproj.io',
        'applicationsets.argoproj.io',
        'applications.argoproj.io',
        '-o',
        'go-template={{range .items}}{{range .status.conditions}}{{if eq .type "Established"}}{{.status}}{{end}}{{end}}{{end}}',
      ) === 'TrueTrueTrue',
    60,
  );
  kube([
    'apply',
    '--server-side',
    '--dry-run=server',
    '--field-manager=careflow-dashboard',
    '-f',
    'infra/argocd-dashboard',
  ]);
}

// Expose only synthetic chart revisions and promotion records to the temporary server.
export function initLabRepo(work) {
  const repo = join(work, 'repo');
  mkdirSync(repo);
  const git = (...args) =>
    cli(
      'git',
      '-C',
      repo,
      '-c',
      'user.name=Lab',
      '-c',
      'user.email=lab@example.invalid',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'core.hooksPath=disabled',
      '-c',
      'core.autocrlf=false',
      ...args,
    );
  git('init', '-q', '-b', 'main');
  return { repo, git };
}

function fixture({ work, read }, server, release) {
  const { repo, git } = initLabRepo(work);
  cpSync('infra/chart', join(repo, 'infra/chart'), { recursive: true });
  if (release) {
    cpSync('apps/api/openapi.json', join(repo, 'openapi.json'));
    cpSync('infra/web/required-api.json', join(repo, 'required-api.json'));
    git('add', 'openapi.json', 'required-api.json');
  }
  const commit = (message) => {
    git('add', 'infra/chart');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  const first = commit('Install');
  const hook = 'infra/chart/templates/migrate.yaml';
  writeFileSync(
    join(repo, hook),
    read(hook)
      .replace('dist/src/db/migrate.js', 'dist/src/db/missing.js')
      .replace('backoffLimit: 2', 'backoffLimit: 0'),
  );
  const broken = commit('Fail migration');
  cpSync(hook, join(repo, hook));
  const next = commit('Repair migration');
  const deployment = 'infra/chart/templates/workloads.yaml';
  writeFileSync(
    join(repo, deployment),
    read(deployment).replace('/health/live', '/health/missing'),
  );
  const unhealthy = commit('Break the API startup probe');
  const url = serveLabRepo(repo, server);
  const promote = (revision, image) => {
    const path = 'infra/environments/dev/release.json';
    mkdirSync(join(repo, 'infra/environments/dev'), { recursive: true });
    writeFileSync(join(repo, path), JSON.stringify({ revision, digest: image.split('@')[1] }));
    git('add', path);
    git('commit', '-qm', 'Promote ' + revision);
  };
  return { first, broken, next, unhealthy, promote, url, repo, git };
}

export function serveLabRepo(repo, server) {
  docker(
    'run',
    '-d',
    '--rm',
    '--name',
    server,
    '--network',
    'kind',
    '--user',
    '1000:1000',
    '-v',
    repo + ':/repo:ro',
    '-v',
    resolve('scripts/platform/git-server.mjs') + ':/serve.mjs:ro',
    'node:24.24.0-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f',
    'node',
    '/serve.mjs',
  );
  return 'http://' + ip(server) + ':8080/chart.git';
}

function publish({ name, run, work }, registry, tags) {
  docker(
    'run',
    '--rm',
    '-d',
    '--network',
    'kind',
    '--name',
    registry,
    'registry:2.8.3@sha256:a3d8aaa63ed8681a604f1dea0aa03f100d5895b6a58ace528858a7b332415373',
  );
  const host = registry + ':5000';
  const dir = '/etc/containerd/certs.d/' + host;
  run(
    'docker',
    [
      'exec',
      '-i',
      name + '-control-plane',
      'sh',
      '-ec',
      'mkdir -p ' + dir + ' && cat > ' + dir + '/hosts.toml',
    ],
    '[host."http://' + host + '"]\n  capabilities = ["pull", "resolve"]\n',
  );
  // Only the disposable kind network sees this registry. No host port or Docker socket.
  const upgrade = name + ':upgrade';
  tags.push(upgrade);
  run(
    'docker',
    ['build', '-t', upgrade, '-'],
    'FROM careflow:preflight\nLABEL exercise=upgrade\n',
  );
  return pushImages(work, host, ['careflow:preflight', upgrade]);
}

function pushImages(work, host, images) {
  return images.map((tag, index) => {
    const archive = join(work, 'release.tar');
    docker('image', 'save', '-o', archive, tag);
    const digest = docker(
      'run',
      '--rm',
      '--network',
      'kind',
      '-v',
      archive + ':/image.tar:ro',
      'quay.io/skopeo/stable:v1.20.0@sha256:47853bb9fb24202af9110531ebd6e43c5f97701254ca290596640290d17942f4',
      'copy',
      '--quiet',
      '--dest-tls-verify=false',
      '--digestfile',
      '/dev/stdout',
      'docker-archive:/image.tar',
      'docker://' + host + '/careflow:' + tag.split(':')[0] + '-r' + index,
    );
    assert.match(digest, /^sha256:[\da-f]{64}$/);
    return host + '/careflow@' + digest;
  });
}

export async function rehearse(lab, mode) {
  const { name, kube, get, probe, read, application } = lab;
  const server = name + '-git',
    registry = name + '-registry',
    tags = [];
  const values = parse(read('infra/local/values.yaml'));
  const cleanup = [];
  try {
    await install(lab);
    const git = fixture(lab, server, mode === 'release');
    const [a, b] = publish(lab, registry, tags);
    assert.notEqual(a, b);
    if (['observe', 'load', 'all'].includes(mode))
      Object.assign(values, await (await import('./observe.mjs')).start(lab, cleanup));
    kube([
      '-n',
      'argocd',
      'rollout',
      'status',
      'deployment/argocd-repo-server',
      '--timeout=240s',
    ]);
    kube([
      '-n',
      'argocd',
      'rollout',
      'status',
      'statefulset/argocd-application-controller',
      '--timeout=240s',
    ]);
    const target = application.spec;
    target.destination.namespace = 'default';
    target.source.repoURL = git.url;
    target.project = 'lab';
    // Surface the intentionally failed PreSync hook without retry backoff.
    target.syncPolicy.retry = { limit: 0 };
    const apply = (obj) => kube(['apply', '-f', '-'], JSON.stringify(obj));
    apply({
      apiVersion: application.apiVersion,
      kind: 'AppProject',
      metadata: { name: 'lab', namespace: 'argocd' },
      spec: {
        sourceRepos: [git.url],
        destinations: [target.destination],
        namespaceResourceWhitelist: [{ group: '*', kind: '*' }],
      },
    });
    // Exercise the real Git file generator. The fault drills still edit their lab Application directly.
    const useSet = mode === 'gitops' || mode === 'release';
    const [project, set] = lab.gitops;
    if (useSet) {
      const generator = set.spec.generators[0].git;
      generator.repoURL = git.url;
      generator.requeueAfterSeconds = 5;
      project.spec.sourceRepos = [git.url];
      project.spec.destinations = [target.destination];
      const source = set.spec.template.spec.source;
      source.repoURL = git.url;
      source.helm.valuesObject = { ...values, image: a.split('@')[0] + '@{{ .digest }}' };
      set.spec.template.spec.destination = target.destination;
      set.spec.template.spec.syncPolicy.retry = { limit: 0 };
      apply(project);
    }
    let bootstrapped = false;
    const promote = (revision, image) => {
      if (useSet) {
        git.promote(revision, image);
        // Let the first reconciliation see a populated repository. Otherwise a
        // refresh can race the empty initial result cached by the repo server.
        if (!bootstrapped) {
          apply(set);
          bootstrapped = true;
          return;
        }
        kube([
          '-n',
          'argocd',
          'annotate',
          'applicationset/careflow-dev',
          'argocd.argoproj.io/application-set-refresh=true',
          '--overwrite',
        ]);
        return;
      }
      target.source.targetRevision = revision;
      target.source.helm.valuesObject = { ...values, image };
      apply(application);
    };
    const deployment = () => JSON.parse(get('get', 'deploy/careflow-api', '-o', 'json')).spec;
    const migration = () => {
      const json = get('get', 'job/careflow-migrate', '--ignore-not-found', '-o', 'json');
      return json ? JSON.parse(json) : undefined;
    };
    const sync = async (revision, image, fail = false) => {
      const previous = migration()?.metadata.uid;
      promote(revision, image);
      await until(
        'Argo ' + revision + ' ' + (fail ? 'rejected' : 'healthy'),
        () => {
          const resource = get(
            '-n',
            'argocd',
            'get',
            'application',
            'careflow',
            '--ignore-not-found',
            '-o',
            'json',
          );
          if (!resource) return false;
          const status = JSON.parse(resource).status;
          const op = status?.operationState;
          if (op?.syncResult?.revision !== revision) return false;
          // Self-healing can replace operationState with a partial sync containing
          // only Deployments. Verify the new Job itself, including its exact digest.
          if (op.phase !== (fail ? 'Failed' : 'Succeeded')) return false;
          const job = migration();
          if (
            !job ||
            job.metadata.uid === previous ||
            job.spec.template.spec.containers[0].image !== image ||
            !job.metadata.annotations?.['helm.sh/hook']?.includes('pre-upgrade')
          )
            return false;
          if (fail)
            return (
              job.status.conditions?.some((c) => c.type === 'Failed' && c.status === 'True') &&
              op.syncResult.resources?.some(
                (r) =>
                  r.name === 'careflow-migrate' &&
                  r.syncPhase === 'PreSync' &&
                  r.hookPhase === 'Failed',
              )
            );
          return (
            job.status.succeeded === 1 &&
            status.sync?.revision === revision &&
            status.sync?.status === 'Synced' &&
            status.health?.status === 'Healthy' &&
            deployment().template.spec.containers[0].image === image
          );
        },
        240,
      );
    };
    await sync(git.first, a);
    probe();
    if (mode === 'release') {
      const { rehearseRelease } = await import('./release-lab.mjs');
      return await rehearseRelease(lab, {
        git,
        a,
        b,
        promote,
        sync,
        tags,
        publish: (images) => pushImages(lab.work, registry + ':5000', images),
      });
    }
    kube(['scale', 'deployment/careflow-api', '--replicas=1']);
    await until(
      'Argo repaired replica drift',
      () => deployment().replicas === (values.apiReplicas ?? 2),
    );
    await sync(git.broken, b, true);
    assert.equal(deployment().template.spec.containers[0].image, a);
    probe();
    await sync(git.next, b);
    probe();
    // A successful migration does not imply that the new API pod is ready.
    promote(git.unhealthy, b);
    await until('Unready surge pod retained both healthy replicas', () => {
      const pods = JSON.parse(get('get', 'pods', '-l', 'app=careflow-api', '-o', 'json')).items;
      const unhealthy = pods.find(
        (p) => p.spec.containers[0].startupProbe.httpGet.path === '/health/missing',
      );
      const live = pods.filter(
        (p) => !p.metadata.deletionTimestamp && p.status.containerStatuses?.[0].ready,
      );
      return (
        unhealthy?.status.phase === 'Running' &&
        unhealthy.status.containerStatuses?.[0].ready === false &&
        live.length === 2
      );
    });
    probe();
    await sync(git.first, a);
    probe();
    if (['drills', 'all'].includes(mode)) await (await import('./drills.mjs')).exercise(lab);
    if (['observe', 'load', 'all'].includes(mode))
      await (await import('./observe.mjs')).verify(lab, mode === 'observe');
    if (['load', 'all'].includes(mode))
      await (
        await import('./load.mjs')
      ).load(
        lab,
        mode === 'all' ? ['smoke', 'spike', ...process.argv.slice(3)] : process.argv.slice(3),
      );
  } catch (e) {
    try {
      kube(['-n', 'argocd', 'get', 'pods']);
      kube([
        '-n',
        'argocd',
        'get',
        'applicationsets',
        '-o',
        'jsonpath={.items[*].status.conditions}',
      ]);
      kube([
        '-n',
        'argocd',
        'get',
        'applications',
        '-o',
        'jsonpath={.items[*].status.conditions} {.items[*].status.operationState.message}',
      ]);
    } catch {
      console.warn('Argo diagnostics unavailable during bootstrap');
    }
    throw e;
  } finally {
    for (const fn of cleanup) {
      try {
        fn();
      } catch {
        console.warn('Check disposable Compose project ' + name);
        process.exitCode = 1;
      }
    }
    for (const container of [server, registry])
      try {
        docker('rm', '-f', container);
      } catch {
        console.warn('Check ' + container);
      }
    for (const tag of tags)
      try {
        docker('image', 'rm', tag);
      } catch {
        console.warn('Check ' + tag);
      }
  }
}
