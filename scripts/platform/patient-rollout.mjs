import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAllDocuments } from 'yaml';
import { until } from './drills.mjs';
import { inspectPortal } from './release-runtime.mjs';
import { sample } from './release-collector.mjs';

const active = 'careflow-patient';

const apiVersion = 'argoproj.io/v1alpha1';

// Run the same check against the candidate and the active Service, without an ingress.
export async function probePortal(host, request = globalThis.fetch, portal = 'patient', hash) {
  const { setTimeout: delay } = await import('node:timers/promises');
  const url = 'http://' + host + ':8080';
  // Pod readiness can precede kube-proxy routing the first connection.
  // Retry only a refused connection within the same five-second deadline.
  async function read(path) {
    const signal = globalThis.AbortSignal.timeout(5000);
    for (;;) {
      try {
        const response = await request(url + path, { signal, redirect: 'error' });
        if (!response.ok) throw Error('Unexpected status ' + response.status + ' at ' + path);
        return response;
      } catch (error) {
        if (signal.aborted || error.cause?.code !== 'ECONNREFUSED') throw error;
        await delay(250, undefined, { signal });
      }
    }
  }
  if (hash && (await (await read('/assets/probe/hash')).text()).trim() !== hash)
    throw Error('Wrong candidate');
  const html = await (await read('/' + portal)).text();
  const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  if (!asset) throw Error('Portal bundle missing');
  const bundle = await read(asset);
  if (!/javascript/i.test(bundle.headers.get('content-type') ?? ''))
    throw Error('Expected a script');
  if (!(await bundle.arrayBuffer()).byteLength) throw Error('Empty script');
  await read('/api/health/ready');
}

// Keep the probe self-contained so the stock API image can run it unchanged.
const smoke =
  'const [,host,portal,hash]=process.argv;const probe=(' +
  probePortal.toString() +
  ');for(let i=0;i<(hash?3:1);i++){if(i)await new Promise(r=>setTimeout(r,5000));await probe(host,fetch,portal,hash)}';

export function analysisTemplate(portal, api) {
  const analysis = {
    apiVersion,
    kind: 'AnalysisTemplate',
    metadata: { name: portal + '-smoke' },
    spec: {
      args: [{ name: 'candidate-hash' }],
      metrics: [
        {
          name: portal + '-assets-and-api',
          count: 1,
          failureLimit: 0,
          provider: {
            job: {
              spec: {
                activeDeadlineSeconds: 100,
                backoffLimit: 0,
                template: {
                  spec: {
                    restartPolicy: 'Never',
                    securityContext: { seccompProfile: { type: 'RuntimeDefault' } },
                    nodeSelector: { 'kubernetes.io/arch': 'amd64' },
                    automountServiceAccountToken: false,
                    containers: [
                      {
                        name: 'probe',
                        resources: {
                          requests: { cpu: '10m', memory: '48Mi' },
                          limits: { cpu: '250m', memory: '128Mi' },
                        },
                        image: api,
                        command: [
                          'node',
                          '--input-type=module',
                          '-e',
                          smoke,
                          portal + '-candidate',
                          portal,
                          '{{args.candidate-hash}}',
                        ],
                        securityContext: {
                          allowPrivilegeEscalation: false,
                          runAsNonRoot: true,
                          runAsUser: 1000,
                          readOnlyRootFilesystem: true,
                          capabilities: { drop: ['ALL'] },
                        },
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      ],
    },
  };

  return analysis;
}

function manifest(web, api, revision) {
  const yaml = execFileSync(
    'helm',
    [
      'template',
      'patient',
      'infra/web',
      '--set',
      'portal=patient,local=true,progressive=true',
      '--set-string',
      'revision=' + revision,
    ],
    { encoding: 'utf8' },
  );
  const resources = parseAllDocuments(yaml).map((doc) => doc.toJS());
  const rollout = resources.find((r) => r.kind === 'Rollout');
  rollout.spec.template.spec.containers[0].image = web;
  return [analysisTemplate('patient', api), ...resources];
}

export async function patientRelease({ get, kube }, git, stable, api) {
  const path = 'patient';
  mkdirSync(join(git.repo, path));
  const digest = (image) => image.split('@')[1];
  const pin = 'active-patient.json';
  function commit(image, record) {
    assert.equal(record.digest, digest(image));
    writeFileSync(join(git.repo, pin), JSON.stringify(record));
    writeFileSync(
      join(git.repo, path, 'release.yaml'),
      manifest(image, api, record.revision)
        .map((doc) => JSON.stringify(doc))
        .join('\n---\n'),
    );
    git.git('add', pin, path);
    git.git('commit', '-qm', 'Select Patient ' + record.digest);
    const revision = git.git('rev-parse', 'HEAD');
    const selected = Date.now();
    kube(
      ['apply', '-f', '-'],
      JSON.stringify({
        apiVersion,
        kind: 'Application',
        metadata: { name: 'patient', namespace: 'argocd' },
        spec: {
          project: 'lab',
          source: { repoURL: git.url, targetRevision: revision, path },
          destination: { namespace: 'default', server: 'https://kubernetes.default.svc' },
          ignoreDifferences: [
            {
              group: '',
              kind: 'Service',
              jsonPointers: ['/spec/selector/rollouts-pod-template-hash'],
            },
          ],
          syncPolicy: {
            automated: { prune: false, selfHeal: true },
            syncOptions: ['RespectIgnoreDifferences=true'],
          },
        },
      }),
    );
    return { revision, selected };
  }
  const list = (kind) => JSON.parse(get('get', kind, '-o', 'json')).items;
  const traffic = () =>
    list('services').find((s) => s.metadata.name === active)?.spec.selector[
      'rollouts-pod-template-hash'
    ];
  async function check(image) {
    await until('Active Patient Service uses ' + digest(image), () => {
      const hash = traffic();
      return (
        hash &&
        list('pods').some(
          (p) =>
            p.metadata.labels?.['rollouts-pod-template-hash'] === hash &&
            p.status.containerStatuses?.[0].ready &&
            p.spec.containers[0].image === image,
        )
      );
    });
    kube([
      'exec',
      'deploy/careflow-api',
      '--',
      'node',
      '--input-type=module',
      '-e',
      smoke,
      active,
    ]);
  }
  const record = () => JSON.parse(git.git('show', 'main:' + pin));
  function observation(selection) {
    return sample(
      'patient',
      list('rollouts')[0],
      list('services').find((s) => s.metadata.name === active),
      list('pods'),
      JSON.parse(get('-n', 'argocd', 'get', 'application', 'patient', '-o', 'json')).status,
      list('analysisruns'),
      selection.revision,
    );
  }
  // The lab's GitOps revision selects a manifest. The Pod annotation names the source.
  async function healthy(selection, target, stage) {
    await until('Argo CD and active Patient Rollout agree on ' + stage, () => {
      const app = JSON.parse(
        get('-n', 'argocd', 'get', 'application', 'patient', '-o', 'json'),
      ).status;
      if (
        app?.sync?.revision !== selection.revision ||
        app.sync.status !== 'Synced' ||
        app.health?.status !== 'Healthy' ||
        app.operationState?.phase !== 'Succeeded' ||
        app.operationState.syncResult?.revision !== selection.revision
      )
        return false;
      const workload = inspectPortal(
        'patient',
        list('rollouts,services,deployments,pods'),
        target.revision,
      );
      return workload.ok && workload.image === target.digest;
    });
    const observed = Date.now();
    console.log(
      'Patient ' + stage + ' from pin to observed healthy (ms)',
      observed - selection.selected,
    );
    return observed;
  }
  commit(stable, { revision: git.first, digest: digest(stable) });
  await check(stable);
  return {
    check,
    active: record,
    async release(image, candidate) {
      const selection = commit(image, candidate);
      await check(image);
      const hash = traffic();
      assert.ok(
        list('analysisruns').some(
          (r) =>
            r.status?.phase === 'Successful' &&
            r.spec.args.some((a) => a.name === 'candidate-hash' && a.value === hash),
        ),
      );
      await healthy(selection, candidate, 'promotion');
      const observed = observation(selection);
      assert.equal(observed?.analysis, 'Successful');
      assert.equal(observed.digest, candidate.digest);
      assert.equal(observed.revision, candidate.revision);
    },
    async reject(image) {
      const previous = record(),
        hash = traffic();
      const rejected = commit(image, { revision: git.unhealthy, digest: digest(image) });
      await until('Missing bundle rejected before switching traffic', () => {
        assert.equal(traffic(), hash);
        return (
          list('analysisruns').some((r) => r.status?.phase === 'Failed') &&
          list('rollouts')[0]?.status?.phase === 'Degraded'
        );
      });
      const detected = Date.now();
      assert.equal(observation(rejected)?.analysis, 'Failed');
      // A transient connection failure must not count as a successful fault drill.
      const probes = list('pods').filter(
        (p) => p.spec.containers[0].name === 'probe' && p.status.phase === 'Failed',
      );
      assert.ok(
        probes.some((p) =>
          get('logs', p.metadata.name).includes('Unexpected status 404 at /assets/missing-'),
        ),
        'The analysis must have reached the intentionally broken bundle',
      );
      await check(image.split('@')[0] + '@' + previous.digest);
      const rollback = commit(image.split('@')[0] + '@' + previous.digest, previous);
      const restored = await healthy(rollback, previous, 'rollback');
      assert.equal(traffic(), hash);
      console.log('Patient rejection and recovery (ms)', {
        detection: detected - rejected.selected,
        reconciliation: restored - detected,
      });
    },
  };
}
