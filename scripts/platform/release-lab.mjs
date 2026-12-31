import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { until } from './drills.mjs';
import { installControllers, verifyKargoAccess } from './release-controllers.mjs';
import { resume } from './release-gate.mjs';
import { preparePromotion, reportReadiness } from './release-feedback.mjs';
import { checkOperations } from './dev-compatibility.mjs';

const version = 'kargo.akuity.io/v1alpha1';
const ns = 'release-lab';
const name = 'patient';
const meta = { namespace: ns, name };

async function replaceController({ get, kube }, kargo, phase) {
  const pods = () =>
    JSON.parse(get('-n', 'kargo', 'get', 'pods', '-o', 'json')).items.filter((p) =>
      p.metadata.name.startsWith('kargo-controller-'),
    );
  const before = pods();
  assert.equal(before.length, 1);
  const uid = kargo.status().metadata.uid;
  kube(['-n', 'kargo', 'delete', 'pod', before[0].metadata.name, '--wait=false']);
  await until('Controller replaced with Promotion ' + phase, () => {
    const current = pods();
    if (
      current.length !== 1 ||
      current[0].metadata.uid === before[0].metadata.uid ||
      !current[0].status?.conditions?.some((c) => c.type === 'Ready' && c.status === 'True')
    )
      return false;
    const promotion = kargo.status();
    assert.equal(promotion.metadata.uid, uid);
    assert.equal(promotion.status.phase, phase);
    return true;
  });
}

async function startKargo({ kube, get }, url, revision) {
  const apply = (kind, spec, metadata = meta) =>
    kube(['apply', '-f', '-'], JSON.stringify({ apiVersion: version, kind, metadata, spec }));
  // Use only the pre-provisioned project namespace. No project admin or dynamic RBAC.
  apply('Warehouse', { subscriptions: [{ git: { repoURL: url, branch: 'candidate' } }] });
  apply('Stage', {
    requestedFreight: [{ origin: { kind: 'Warehouse', name }, sources: { direct: true } }],
    promotionTemplate: {
      spec: {
        steps: [
          {
            uses: 'argocd-wait',
            retry: { timeout: '5m' },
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
    status: () => {
      const attempts = resources('promotions').filter(
        (p) => p.spec.stage === name && p.spec.freight === freight,
      );
      assert.ok(attempts.length <= 1, 'Unexpected duplicate Promotion');
      return attempts[0];
    },
  };
}

export async function rehearseRelease(lab, { git, a, b, promote, sync, tags, publish }) {
  const { get, run } = lab;
  await installControllers(lab);
  verifyKargoAccess(lab);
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
    attempt: randomUUID(),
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
  const pin = (ref) => gitRead(ref, 'infra/environments/dev/release.json');
  const snapshot = () => ({
    definition,
    pending: gitRead('candidate', file),
    active: rollout.active(),
    pin: pin('main'),
    freight: kargo.freight,
    promotion: kargo.status(),
    applications: JSON.parse(get('-n', 'argocd', 'get', 'applications', '-o', 'json')).items,
    objects: JSON.parse(get('get', 'deployments,jobs,pods', '-o', 'json')).items,
    document: gitRead(candidate.api.revision, 'openapi.json'),
    required: gitRead(candidate.revision, 'required-api.json').patient,
  });
  const decision = () => resume({ ...snapshot(), portal: name, candidate });
  const head = () => git.git('rev-parse', 'main');
  const report = () =>
    reportReadiness(
      lab.ssm.put,
      { portal: name, source, base: head(), candidate: gitRead(source, file) },
      snapshot,
    );
  // The Git writer cannot inspect the cluster. Re-read both Git refs instead
  // of taking a target or a contract from the private observer.
  const prepare = () =>
    preparePromotion(lab.ssm.get, () => {
      const base = head();
      if (git.git('rev-parse', 'candidate') !== source) return;
      const pending = gitRead(source, file);
      const api = pin(base);
      if (api.revision !== pending.api.revision || api.digest !== pending.api.digest) return;
      checkOperations(
        name,
        gitRead(pending.revision, 'required-api.json')[name],
        gitRead(api.revision, 'openapi.json'),
      );
      return { portal: name, source, base, candidate: pending };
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
  await replaceController(lab, kargo, 'Running');
  assert.equal(decision(), 'wait');
  assert.equal(lab.ssm.get({ Name: '/careflow/release-lab/readiness/patient' }), undefined);
  report();
  assert.equal(prepare(), undefined);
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
  assert.equal(prepare(), undefined);
  report();
  const superseded = prepare();
  assert.equal(typeof superseded, 'function');
  report();
  assert.throws(superseded, /evidence changed/);
  console.log('SSM replaced stale evidence and blocked a queued proposal.');
  const publishOnce = async (acknowledge = () => {}) => {
    const active = rollout.active();
    if (active.digest === candidate.digest && active.revision === candidate.revision)
      return 'already active';
    const base = head();
    const beforeMerge = prepare();
    assert.ok(beforeMerge, 'Missing fresh SSM evidence');
    beforeMerge();
    assert.equal(head(), base);
    await rollout.release(next, gitRead(source, file));
    acknowledge();
    return 'promote';
  };
  await replaceController(lab, kargo, 'Succeeded');
  const parent = git.git('rev-parse', 'main');
  await assert.rejects(
    publishOnce(() => {
      throw Error('Lost acknowledgement');
    }),
    /Lost acknowledgement/,
  );
  const selected = git.git('rev-parse', 'main');
  assert.equal(prepare(), undefined);
  assert.equal(git.git('rev-list', '--count', parent + '..' + selected), '1');
  assert.equal(await publishOnce(), 'already active');
  assert.equal(git.git('rev-parse', 'main'), selected);
  console.log('Duplicate completion created no second Git release.');
  await rollout.reject(broken);
  await rollout.check(next);
}
