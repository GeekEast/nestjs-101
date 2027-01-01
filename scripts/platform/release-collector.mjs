// A failed sample cannot hold up publication. No Kargo, AWS or GitHub credentials.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { portals } from '../ci/components.mjs';
import { cluster } from './release-cluster.mjs';
import { discover, recordSample, reconcileTraces } from './release-history.mjs';
import { inspectPortal } from './release-runtime.mjs';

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
  if (s.phase === 'Degraded' && ['Failed', 'Error'].includes(analysis)) return common;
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

export async function capture(portal, read = cluster) {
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
  const snapshots = await Promise.allSettled(portals.map((p) => capture(p, io)));
  for (const result of snapshots)
    if (result.status === 'fulfilled') recordSample(state, result.value);
  state.unavailable = portals.filter((_, i) => snapshots[i].status === 'rejected');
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
      'Portal history',
      JSON.stringify({
        checked: state.checkedAt,
        unavailable: state.unavailable,
        githubUnavailable: !!state.githubUnavailable,
        windowGap: !!state.windowGap,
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
