import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { compare, readerContract } from '../contracts.mjs';
import { join } from 'node:path';
import { until } from './drills.mjs';
import { installControllers, verifyKargoAccess, verifyPilot } from './release-controllers.mjs';
import { resume } from './release-gate.mjs';
import { preparePromotion, reportReadiness, publishWhenReady } from './release-feedback.mjs';
import { checkOperations } from './dev-compatibility.mjs';

const ns = 'release-lab';
const name = 'patient';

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
  const yaml = execFileSync(
    'helm',
    [
      'template',
      'release',
      'infra/release-platform',
      '-n',
      ns,
      '--set',
      'enabled=true',
      '--set-string',
      'labRepository=' + url,
    ],
    { encoding: 'utf8' },
  );
  kube(['apply', '-f', '-'], yaml);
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
    // ProjectConfig must create the Promotion without a client-side write.
    status: () => {
      const attempts = resources('promotions').filter(
        (p) => p.spec.stage === name && p.spec.freight === freight,
      );
      assert.ok(attempts.length <= 1, 'Unexpected duplicate Promotion');
      return attempts[0];
    },
  };
}

// Require the actual oasdiff diagnostic. A registry error cannot pass a negative test.
export function rehearsePayloads() {
  const schema = JSON.parse(readFileSync('apps/api/openapi.json', 'utf8'));
  const before = JSON.stringify(readerContract('patient', ['POST /appointments'], schema));
  function change(mutator, code) {
    const after = JSON.parse(before);
    mutator(after.components.schemas);
    const run = () => compare(before, JSON.stringify(after), 'pipe');
    if (code)
      assert.throws(
        run,
        (e) => e.status === 1 && (String(e.stdout) + String(e.stderr)).includes(code),
      );
    else run();
  }
  change((s) => (s.BookInput.properties.example = { type: 'string' }));
  change((s) => {
    s.BookInput.properties.example = { type: 'string' };
    s.BookInput.required.push('example');
  }, 'new-required-request-property');
  change((s) => {
    delete s.AppointmentView.properties.id;
    s.AppointmentView.required = s.AppointmentView.required.filter((k) => k !== 'id');
  }, 'response-required-property-removed');
  console.log('Additive input accepted, stricter input and missing response field rejected');
}

export async function rehearseRelease(lab, { git, a, b, promote, sync, tags, publish }) {
  const { get, run } = lab;
  rehearsePayloads();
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
  const staged = Date.now();
  await sync(git.broken, b, true);
  const kargo = await startKargo(lab, git.url, source);
  const discovered = Date.now();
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
      lab.ssm,
      { portal: name, source, base: head(), candidate: gitRead(source, file) },
      snapshot,
    );
  // The Git writer cannot inspect the cluster. Re-read both Git refs instead
  // of taking a target or a contract from the private observer.
  const current = () => {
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
  };
  const prepare = () => preparePromotion(lab.ssm.get, current);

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
  const admitted = Date.now();
  console.log('Patient Kargo observations including fault drill (ms)', {
    toDiscovery: discovered - staged,
    toApproval: admitted - discovered,
  });
  lab.probe();
  assert.equal(prepare(), undefined);
  report();
  const queued = prepare();
  assert.equal(typeof queued, 'function');
  report();
  queued();
  console.log('Duplicate positive observation preserved the queued proposal.');
  let parent;
  function winQueue() {
    const peer = 'infra/environments/dev/support-release.json';
    writeFileSync(
      join(git.repo, peer),
      JSON.stringify({ revision: git.next, digest: candidate.digest }),
    );
    git.git('add', peer);
    git.git('commit', '-qm', 'Select a peer portal in the disposable repo');
    parent = head();
    assert.throws(queued, /evidence changed/);
    assert.equal(prepare(), undefined);
  }
  const publishOnce = async (acknowledge = () => {}) => {
    const active = rollout.active();
    if (active.digest === candidate.digest && active.revision === candidate.revision)
      return 'already active';
    return publishWhenReady({
      get: lab.ssm.get,
      current,
      git: git.git,
      // The independent observer gets another turn outside the lock.
      sleep() {
        assert.ok(parent);
        report();
        prepare()();
        console.log('Rechecked Patient against the new peer commit.');
      },
      enqueue(locked) {
        if (!parent) winQueue();
        return locked(async (beforeMerge) => {
          beforeMerge();
          await rollout.release(next, gitRead(source, file));
          acknowledge();
        });
      },
    });
  };
  await replaceController(lab, kargo, 'Succeeded');
  report();
  queued();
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
  verifyPilot(lab);
}
