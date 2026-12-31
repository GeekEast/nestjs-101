import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { until } from './drills.mjs';
import { installControllers } from './release-controllers.mjs';
import { resume } from './release-gate.mjs';

const version = 'kargo.akuity.io/v1alpha1';
const ns = 'release-lab';
const name = 'patient';
const meta = { namespace: ns, name };

async function startKargo({ kube, get }, url, revision) {
  const apply = (kind, spec, metadata = meta) =>
    kube(['apply', '-f', '-'], JSON.stringify({ apiVersion: version, kind, metadata, spec }));
  apply('Project', undefined, { name: ns });
  await until('Kargo project ready', () =>
    get('get', 'ns', ns, '--ignore-not-found', '-o', 'name'),
  );
  apply('Warehouse', { subscriptions: [{ git: { repoURL: url, branch: 'candidate' } }] });
  apply('Stage', {
    requestedFreight: [{ origin: { kind: 'Warehouse', name }, sources: { direct: true } }],
    promotionTemplate: {
      spec: {
        steps: [
          {
            uses: 'argocd-wait',
            retry: { timeout: '3m' },
            config: {
              apps: [
                {
                  name: 'careflow',
                  namespace: 'argocd',
                  waitFor: ['health', 'sync', 'operation'],
                },
              ],
            },
          },
        ],
      },
    },
  });
  const resources = (kind) => JSON.parse(get('-n', ns, 'get', kind, '-o', 'json')).items;
  let freight;
  await until(
    'Kargo discovered the immutable Patient candidate',
    () => {
      freight = resources('freights').find((item) =>
        item.commits?.some((c) => c.id === revision),
      )?.metadata.name;
      if (!freight) {
        const message = resources('warehouse')[0]?.status?.message;
        if (message) console.log(message.slice(0, 180));
      }
      return freight;
    },
    90,
  );
  return {
    freight,
    // Kargo's admission webhook names the Promotion and copies the Stage steps.
    begin: () =>
      kube(
        ['create', '-f', '-'],
        JSON.stringify({
          apiVersion: version,
          kind: 'Promotion',
          metadata: { namespace: ns, generateName: 'patient-' },
          spec: { stage: name, freight },
        }),
      ),
    status: () =>
      resources('promotions').find((p) => p.spec.stage === name && p.spec.freight === freight),
  };
}

export async function rehearseRelease(lab, { git, a, b, promote, sync, tags, publish }) {
  const { get, run } = lab;
  await installControllers(lab);
  const images = ['careflow-patient:preflight'];
  for (const key of ['broken', 'upgrade']) {
    const tag = lab.name + ':' + key + '-patient';
    tags.push(tag);
    const change =
      key === 'broken'
        ? "USER 0\nRUN sed -i 's|/assets/|/assets/missing-|g' /site/index.html\nUSER 101:101"
        : 'LABEL exercise=patient-upgrade';
    run(
      'docker',
      ['build', '-t', tag, '-'],
      'FROM careflow-patient:preflight\n' + change + '\n',
    );
    images.push(tag);
  }
  const [stable, broken, next] = publish(images);
  const { patientRelease } = await import('./patient-rollout.mjs');
  const rollout = await patientRelease(lab, git, stable, a);
  const file = 'patient-release.json';
  const candidate = {
    revision: git.next,
    digest: next.split('@')[1],
    api: { revision: git.next, digest: b.split('@')[1] },
  };
  writeFileSync(join(git.repo, file), JSON.stringify(candidate));
  git.git('add', file);
  git.git('commit', '-qm', 'Stage Patient while API migration is pending');
  const source = git.git('rev-parse', 'HEAD');
  git.git('branch', 'candidate', source);
  const kargo = await startKargo(lab, git.url, source);
  const gitRead = (ref, file) => JSON.parse(git.git('show', ref + ':' + file));
  const definition = {
    application: 'careflow',
    deployments: ['api', 'worker', 'relay'],
    migration: 'migrate',
  };
  const decision = () =>
    resume({
      portal: name,
      definition,
      candidate: gitRead(source, file),
      pending: gitRead('candidate', file),
      active: rollout.active(),
      pin: gitRead('main', 'infra/environments/dev/release.json'),
      freight: kargo.freight,
      promotion: kargo.status(),
      applications: JSON.parse(get('-n', 'argocd', 'get', 'applications', '-o', 'json')).items,
      objects: JSON.parse(get('get', 'deployments,jobs,pods', '-o', 'json')).items,
      document: gitRead(candidate.api.revision, 'openapi.json'),
      required: gitRead(candidate.revision, 'required-api.json').patient,
    });
  await sync(git.broken, b, true);
  kargo.begin();
  await until('Kargo processed the candidate during the failed migration', () => {
    const status = kargo.status()?.status;
    if (['Failed', 'Errored'].includes(status?.phase)) throw Error(status.message);
    assert.notEqual(status?.phase, 'Succeeded', 'Kargo skipped the failed API migration');
    return status?.phase === 'Running';
  });
  assert.equal(decision(), 'wait');
  console.log('Migration failed. Retained the original Patient release.');
  await rollout.check(stable);
  lab.probe();
  promote(git.next, b);
  await until(
    'Kargo and runtime checks agree on the repaired API',
    () => {
      const status = kargo.status()?.status;
      if (['Failed', 'Errored'].includes(status?.phase)) throw Error(status.message);
      return status?.phase === 'Succeeded' && decision() === 'promote';
    },
    240,
  );
  lab.probe();
  const publishOnce = async () => {
    const base = git.git('rev-parse', 'main');
    const result = decision();
    if (result === 'promote') {
      assert.equal(git.git('rev-parse', 'main'), base);
      await rollout.release(next, candidate);
    }
    return result;
  };
  assert.equal(await publishOnce(), 'promote');
  const selected = git.git('rev-parse', 'main');
  assert.equal(await publishOnce(), 'already active');
  assert.equal(git.git('rev-parse', 'main'), selected);
  console.log('Duplicate completion created no second Git release.');
  await rollout.reject(broken);
  await rollout.check(next);
}
