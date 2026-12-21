import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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

function install({ kube, work, read }) {
  const file = join(work, 'argo.yaml');
  cli(
    process.platform === 'win32' ? 'curl.exe' : 'curl',
    '-fsSL',
    '--retry',
    '3',
    'https://raw.githubusercontent.com/argoproj/argo-cd/v3.6.7/manifests/core-install.yaml',
    '-o',
    file,
  );
  const yaml = read(file);
  assert.equal(
    createHash('sha256').update(yaml).digest('hex'),
    '4ef58c3726ada9932de025ac6891cf473e2aefacfbf4d70b63a44f287947094f',
  );
  kube(['create', 'namespace', 'argocd']);
  kube(
    ['apply', '--server-side', '-n', 'argocd', '-f', '-'],
    yaml
      .replaceAll(
        'image: quay.io/argoproj/argocd:v3.6.7',
        'image: quay.io/argoproj/argocd:v3.6.7@sha256:a7a33ec4006a976e962585ba7333777e5c065ba92e7860b4d5f8a91f6e826910',
      )
      .replaceAll(
        'image: public.ecr.aws/docker/library/redis:8.10.1-alpine',
        'image: public.ecr.aws/docker/library/redis:8.10.1-alpine@sha256:ef216d85ec44f4fdf7c0e6df2d1757a4734ed32fbb278cabd3181b5a27353b79',
      ),
  );
}

// Only the chart enters this server. No checkout credentials, remotes or Secrets.
function fixture({ work, read }, server) {
  const repo = join(work, 'repo');
  mkdirSync(repo);
  cpSync('infra/chart', join(repo, 'infra/chart'), { recursive: true });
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
  return { first, broken, next, unhealthy, url: 'http://' + ip(server) + ':8080/chart.git' };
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
  return ['careflow:preflight', upgrade].map((tag, index) => {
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
      'docker://' + host + '/careflow:r' + index,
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
    install(lab);
    const git = fixture(lab, server);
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
    const deployment = () => JSON.parse(get('get', 'deploy/careflow-api', '-o', 'json')).spec;
    const migration = () => {
      const json = get('get', 'job/careflow-migrate', '--ignore-not-found', '-o', 'json');
      return json ? JSON.parse(json) : undefined;
    };
    const sync = async (revision, image, fail = false) => {
      const previous = migration()?.metadata.uid;
      target.source.targetRevision = revision;
      target.source.helm.valuesObject = { ...values, image };
      apply(application);
      await until(
        'Argo ' + revision + ' ' + (fail ? 'rejected' : 'healthy'),
        () => {
          const status = JSON.parse(
            get('-n', 'argocd', 'get', 'application', 'careflow', '-o', 'json'),
          ).status;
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
    target.source.targetRevision = git.unhealthy;
    apply(application);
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
    kube(['-n', 'argocd', 'get', 'pods']);
    kube([
      '-n',
      'argocd',
      'get',
      'applications',
      '-o',
      'jsonpath={.items[*].status.conditions} {.items[*].status.operationState.message}',
    ]);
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
