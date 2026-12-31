import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAllDocuments } from 'yaml';
import { until } from './drills.mjs';

const active = 'careflow-patient';
const preview = 'patient-candidate';
const apiVersion = 'argoproj.io/v1alpha1';

// Run the same check against the candidate and the active Service, without an ingress.
export async function probePatient(host, request = globalThis.fetch) {
  const { setTimeout: delay } = await import('node:timers/promises');
  const url = 'http://' + host + ':8080';
  // Pod readiness can precede kube-proxy routing the first connection.
  // Retry only a refused connection within the same five-second deadline.
  async function read(path) {
    const signal = globalThis.AbortSignal.timeout(5000);
    for (;;) {
      try {
        const response = await request(url + path, { signal });
        if (!response.ok) throw Error('Unexpected status ' + response.status + ' at ' + path);
        return response;
      } catch (error) {
        if (signal.aborted || error.cause?.code !== 'ECONNREFUSED') throw error;
        await delay(250, undefined, { signal });
      }
    }
  }
  const html = await (await read('/patient')).text();
  const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  if (!asset) throw Error('Patient bundle missing');
  const bundle = await read(asset);
  if (!/javascript/i.test(bundle.headers.get('content-type') ?? ''))
    throw Error('Expected a script');
  await read('/api/health/ready');
}

// Keep the probe self-contained so the stock API image can run it unchanged.
const smoke = 'await (' + probePatient.toString() + ')(process.argv[1]);';

function manifest(web, api) {
  const yaml = execFileSync(
    'helm',
    ['template', 'patient', 'infra/web', '--set', 'portal=patient,local=true'],
    { encoding: 'utf8' },
  );
  const [service, deployment] = parseAllDocuments(yaml).map((doc) => doc.toJS());
  const template = deployment.spec.template;
  template.spec.containers[0].image = web;
  const analysis = {
    apiVersion,
    kind: 'AnalysisTemplate',
    metadata: { name: 'patient-smoke' },
    spec: {
      metrics: [
        {
          name: 'patient-assets-and-api',
          count: 1,
          failureLimit: 0,
          provider: {
            job: {
              spec: {
                activeDeadlineSeconds: 60,
                backoffLimit: 0,
                template: {
                  spec: {
                    restartPolicy: 'Never',
                    automountServiceAccountToken: false,
                    containers: [
                      {
                        name: 'probe',
                        image: api,
                        command: ['node', '--input-type=module', '-e', smoke, preview],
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
  const rollout = {
    apiVersion,
    kind: 'Rollout',
    metadata: { name: active },
    spec: {
      ...deployment.spec,
      replicas: 1,
      strategy: {
        blueGreen: {
          activeService: active,
          previewService: preview,
          scaleDownDelaySeconds: 10,
          autoPromotionEnabled: true,
          prePromotionAnalysis: { templates: [{ templateName: 'patient-smoke' }] },
        },
      },
    },
  };
  return [service, { ...service, metadata: { name: preview } }, analysis, rollout];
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
      manifest(image, api)
        .map((doc) => JSON.stringify(doc))
        .join('\n---\n'),
    );
    git.git('add', pin, path);
    git.git('commit', '-qm', 'Select Patient ' + record.digest);
    const revision = git.git('rev-parse', 'HEAD');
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
          syncPolicy: { automated: { prune: false, selfHeal: false } },
        },
      }),
    );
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
  commit(stable, { revision: git.first, digest: digest(stable) });
  await check(stable);
  return {
    check,
    active: record,
    async release(image, candidate) {
      commit(image, candidate);
      await check(image);
      assert.ok(list('analysisruns').some((r) => r.status?.phase === 'Successful'));
    },
    async reject(image) {
      const previous = record(),
        hash = traffic();
      commit(image, { revision: git.unhealthy, digest: digest(image) });
      await until('Missing bundle rejected before switching traffic', () => {
        assert.equal(traffic(), hash);
        return (
          list('analysisruns').some((r) => r.status?.phase === 'Failed') &&
          list('rollouts')[0]?.status?.phase === 'Degraded'
        );
      });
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
      commit(image.split('@')[0] + '@' + previous.digest, previous);
      await until(
        'Git rollback reconciled',
        () => list('rollouts')[0]?.status?.phase === 'Healthy',
      );
    },
  };
}
