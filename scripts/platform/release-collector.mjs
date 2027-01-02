// A failed sample cannot hold up publication. No Kargo, AWS or GitHub credentials.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { portals } from '../ci/components.mjs';
import { cluster } from './release-cluster.mjs';
import { discover, recordSample, reconcileTraces } from './release-history.mjs';
import { inspectPortal, requiresFileWorker, summarize } from './release-runtime.mjs';

const releases = '/api/v1/namespaces/careflow-dev-release/configmaps/release-history';
const argo = '/apis/argoproj.io/v1alpha1/namespaces/';
const hash = 'rollouts-pod-template-hash';

export function sample(portal, controller, service, pods, app, runs, manifestRevision) {
  const { status: s, spec, metadata } = controller;
  const target = s?.currentPodHash;
  const revision = spec.template.metadata.annotations?.['careflow.io/revision'];
  const digest = spec.template.spec.containers[0].image.split('@')[1];
  if (
    !/^[0-9a-f]{40}$/.test(revision) ||
    !/^sha256:[a-f0-9]{64}$/.test(digest) ||
    !/^[a-z0-9]+$/.test(target ?? '') ||
    !metadata.uid ||
    metadata.name !== 'careflow-' + portal ||
    Number(s.observedGeneration) !== metadata.generation
  )
    return;
  const pre = s.blueGreen?.prePromotionAnalysisRunStatus;
  const run = runs.find(
    (r) =>
      r.metadata.name === pre?.name &&
      r.metadata.ownerReferences?.some(
        (o) => o.kind === 'Rollout' && o.controller && o.uid === metadata.uid,
      ) &&
      r.metadata.labels?.[hash] === target &&
      r.metadata.labels?.['rollout-type'] === 'PrePromotion' &&
      r.spec.args?.some((a) => a.name === 'candidate-hash' && a.value === target),
  );
  if (!run?.status || run.status.phase !== pre.status) return;
  const { startedAt: progressingAt, completedAt, phase: analysis } = run.status;
  if (!(Date.parse(progressingAt) <= Date.parse(completedAt))) return;
  const common = { portal, revision, digest, progressingAt, analysis, target };
  if (s.phase === 'Degraded' && ['Failed', 'Error'].includes(analysis))
    return { ...common, failedAt: completedAt };
  const healthyAt = s.conditions?.find(
    (c) => c.type === 'Healthy' && c.status === 'True' && c.reason === 'RolloutHealthy',
  )?.lastTransitionTime;
  const expected = manifestRevision ?? revision;
  const active = service.spec?.selector?.[hash];
  if (
    analysis !== 'Successful' ||
    !(Date.parse(completedAt) <= Date.parse(healthyAt)) ||
    active !== target ||
    app.sync?.revision !== expected ||
    app.sync?.status !== 'Synced' ||
    app.health?.status !== 'Healthy' ||
    app.operationState?.phase !== 'Succeeded' ||
    app.operationState.syncResult?.revision !== expected
  )
    return;
  const check = inspectPortal(portal, [controller, service, ...pods], revision);
  if (!check.ok || check.image !== digest) return;
  return {
    ...common,
    active,
    healthyAt,
    ok: true,
    parity: true,
    sync: 'Synced',
    health: 'Healthy',
    phase: 'Succeeded',
  };
}

const backend = {
  application: 'careflow',
  deployments: ['api', 'worker', 'relay'],
  migration: 'migrate',
};

// A sync can finish before Deployments are available. Recheck live pods independently.
// Use controller clocks, never the later polling time or an unrelated readiness transition.
export function apiSample(app, job, objects) {
  const op = app.status?.operationState;
  const revision = op?.syncResult?.revision;
  const digest = job.spec.template.spec.containers[0].image.split('@')[1];
  const migrationStart = job.status?.startTime;
  if (
    !/^[0-9a-f]{40}$/.test(revision) ||
    !/^sha256:[a-f0-9]{64}$/.test(digest) ||
    job.metadata.name !== 'careflow-migrate' ||
    !(Date.parse(op.startedAt) <= Date.parse(migrationStart))
  )
    return;
  const base = { portal: 'api', revision, digest, progressingAt: migrationStart };
  const failed = job.status.conditions?.find((c) => c.type === 'Failed' && c.status === 'True');
  if (
    failed &&
    ['Failed', 'Error'].includes(op.phase) &&
    Date.parse(failed.lastTransitionTime) >= Date.parse(migrationStart)
  ) {
    return { ...base, analysis: 'Failed', failedAt: failed.lastTransitionTime };
  }
  const migrationEnd = job.status.completionTime;
  if (!(
    Date.parse(migrationStart) <= Date.parse(migrationEnd) &&
    Date.parse(migrationEnd) <= Date.parse(op.finishedAt)
  ))
    return;
  const projection = objects.some(
    (o) => o.kind === 'Deployment' && o.metadata.name === 'careflow-projection',
  );
  if (
    !projection &&
    (app.spec?.source?.helm?.valuesObject?.devAuthorization ?? 'disabled') !== 'disabled'
  )
    return;
  const result = summarize({ api: backend }, [...objects, job], [app], {
    release: { api: { revision, digest } },
  });
  if (!result.ok) return;
  const { workloads, parity, sync, health, phase } = result.components[0];
  const ready = {};
  for (const { role } of workloads.filter((w) => w.role !== 'migrate')) {
    const controller = objects.find(
      (o) => o.kind === 'Deployment' && o.metadata.name === 'careflow-' + role,
    );
    const clock = controller.status.conditions?.find(
      (c) =>
        c.type === 'Progressing' &&
        c.status === 'True' &&
        c.reason === 'NewReplicaSetAvailable',
    )?.lastUpdateTime;
    if (!(Date.parse(clock) >= Date.parse(migrationEnd))) return;
    ready[role] = clock;
  }
  const healthyAt = new Date(
    Math.max(...[op.finishedAt, ...Object.values(ready)].map(Date.parse)),
  ).toISOString();
  return {
    ...base,
    analysis: 'Successful',
    ok: true,
    parity,
    sync,
    health,
    phase,
    migrationEnd,
    ready,
    syncedAt: op.finishedAt,
    healthyAt,
  };
}

async function captureApi(read) {
  const app = await read(argo + 'argocd/applications/careflow');
  const deployment = (role) =>
    read('/apis/apps/v1/namespaces/careflow/deployments/careflow-' + role);
  const [job, pods, migrations, projection, ...objects] = await Promise.all([
    read('/apis/batch/v1/namespaces/careflow/jobs/careflow-migrate'),
    read(
      '/api/v1/namespaces/careflow/pods?labelSelector=app%20in%20(careflow-api,careflow-worker,careflow-relay,careflow-projection,careflow-files)',
    ),
    read('/api/v1/namespaces/careflow/pods?labelSelector=job-name%3Dcareflow-migrate'),
    deployment('projection').catch((e) => {
      if (e.status !== 404) throw e;
    }),
    ...backend.deployments.map(deployment),
  ]);
  if (projection) objects.push(projection);
  if (requiresFileWorker(objects)) objects.push(await deployment('files'));
  return apiSample(app, job, [
    ...objects,
    ...[
      ...pods.items,
      ...migrations.items.filter(
        (p) =>
          p.metadata.ownerReferences?.some((o) => o.controller && o.uid === job.metadata.uid) &&
          p.status.phase === 'Succeeded',
      ),
    ].map((p) => ({ ...p, kind: 'Pod' })),
  ]);
}

export async function capture(portal, read = cluster) {
  if (portal === 'api') return captureApi(read);
  const name = 'careflow-' + portal;
  const controller = await read(argo + 'careflow/rollouts/' + name);
  if (!['Healthy', 'Degraded'].includes(controller.status?.phase)) return;
  const filter = '?labelSelector=app%3D' + name + '-bg';
  const [service, pods, app, analyses] = await Promise.all([
    read('/api/v1/namespaces/careflow/services/' + name),
    read('/api/v1/namespaces/careflow/pods' + filter),
    read(argo + 'argocd/applications/' + name),
    read(argo + 'careflow/analysisruns' + filter),
  ]);
  return sample(
    portal,
    controller,
    service,
    pods.items.map((p) => ({ ...p, kind: 'Pod' })),
    app.status,
    analyses.items,
  );
}

export async function cycle(io = cluster, lookup = discover, now = Date.now()) {
  const cm = await io(releases);
  const before = cm.data?.['history.json'];
  const state = before ? JSON.parse(before) : { version: 1, samples: [], runs: [], rows: [] };
  assert.equal(state.version, 1);
  const components = [...portals, 'api'];
  const snapshots = await Promise.allSettled(components.map((p) => capture(p, io)));
  for (const result of snapshots)
    if (result.status === 'fulfilled') recordSample(state, result.value);
  state.unavailable = components.filter((_, i) => snapshots[i].status === 'rejected');
  if (!state.checkedAt || now - Date.parse(state.checkedAt) >= 180000) {
    try {
      await lookup(state);
      delete state.githubUnavailable;
    } catch {
      state.githubUnavailable = true;
      state.checkedAt = new Date(now).toISOString();
    }
  }
  reconcileTraces(state);
  const json = JSON.stringify(state);
  assert.ok(Buffer.byteLength(json) < 900000);
  if (json !== before) {
    // Kubernetes rejects stale resourceVersion. Read the winner on the next pass.
    await io(releases, { ...cm, data: { 'history.json': json } });
    console.log(
      'Release history',
      JSON.stringify({
        checked: state.checkedAt,
        unavailable: state.unavailable,
        githubUnavailable: !!state.githubUnavailable,
        windowGap: !!(state.windowGap || state.backend?.windowGap),
        pending: state.runs.filter((r) => r.gaps.length).length,
        samples: state.samples.length,
        latest: state.rows.slice(0, 3).map((r) => [r.portal, r.number, r.state]),
      }),
    );
  }
  return state;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  while (true) {
    try {
      await cycle();
    } catch (error) {
      console.error('History update failed', error.name, error.status ?? '');
    }
    await delay(20000);
  }
}
