const hash = /^[a-f0-9]{40}$/;
const digest = /sha256:[a-f0-9]{64}$/;
const sha = (value) => (typeof value === 'string' ? (value.match(digest)?.[0] ?? null) : null);

// Doctor uses the workload revision. Release verification also requires the Argo revision.
export function inspectPortal(role, objects, revision) {
  const controller = objects.find(
    (o) => o.kind === 'Rollout' && o.metadata.name === 'careflow-' + role,
  );
  const source =
    revision ?? controller?.spec.template.metadata?.annotations?.['careflow.io/revision'];
  const workload = inspect(role, objects, false, source);
  return { ...workload, ok: Boolean(controller && hash.test(source) && workload.ok) };
}

function inspect(role, objects, migration, revision) {
  const name = 'careflow-' + role;
  const find = (kind) => objects.find((o) => o.kind === kind && o.metadata.name === name);
  const progressive = !migration && find('Rollout');
  const selector = find('Service')?.spec?.selector;
  const key = 'rollouts-pod-template-hash';
  const controller = progressive || find(migration ? 'Job' : 'Deployment');
  const status = controller?.status ?? {};
  const desired = migration ? 1 : (controller?.spec.replicas ?? 0);
  const ready = (migration ? status.succeeded : status.readyReplicas) ?? 0;
  const image = sha(controller?.spec.template.spec.containers[0].image);
  const pods = objects.filter(
    (o) =>
      o.kind === 'Pod' &&
      o.metadata.name.startsWith(name + '-') &&
      !o.metadata.deletionTimestamp &&
      (!progressive ||
        (selector?.[key] &&
          Object.entries(selector).every(([k, v]) => o.metadata.labels?.[k] === v))),
  );
  const containers = pods.map((p) => p.status?.containerStatuses?.[0]);
  const running = containers.map((c) => sha(c?.imageID));
  const active =
    !progressive ||
    (!find('Deployment') &&
      status.phase === 'Healthy' &&
      status.stableRS &&
      status.stableRS === status.currentPodHash &&
      status.stableRS === selector?.[key] &&
      selector.app === name + '-bg' &&
      controller.spec.strategy?.blueGreen?.activeService === name &&
      controller.spec.template.metadata?.annotations?.['careflow.io/revision'] === revision &&
      pods.every((p) => p.metadata.annotations?.['careflow.io/revision'] === revision));
  const rollout = migration
    ? status.conditions?.some((c) => c.type === 'Complete' && c.status === 'True')
    : active &&
      Number(status.observedGeneration) === controller?.metadata.generation &&
      status.availableReplicas === desired &&
      status.updatedReplicas === desired;
  const ok = Boolean(
    rollout &&
    desired > 0 &&
    ready === desired &&
    pods.length === desired &&
    image &&
    pods.every(
      (p, i) =>
        running[i] === image &&
        (migration
          ? p.status.phase === 'Succeeded'
          : containers[i]?.ready && p.status.phase === 'Running'),
    ),
  );
  return {
    role,
    desired,
    ready,
    restarts: containers.reduce((n, c) => n + (c?.restartCount ?? 0), 0),
    image,
    running,
    ok,
  };
}

// The Deployment advertises this dependency only after moving the scanner off API pods.
// Old API releases also set CAREFLOW_FILES, so the environment flag alone is ambiguous.
export function requiresFileWorker(objects) {
  return objects.some(
    (o) =>
      o.kind === 'Deployment' &&
      o.metadata.name === 'careflow-api' &&
      o.metadata.annotations?.['careflow.io/file-worker'] === 'required',
  );
}

export function summarize(releases, objects, applications, expected) {
  const components = Object.entries(releases).map(([key, definition]) => {
    const { application, deployments, migration } = definition;
    const s = applications.find((a) => a.metadata.name === application)?.status;
    const revision = hash.test(s?.sync?.revision) ? s.sync.revision : null;
    const workloads = deployments.map((role) =>
      key === 'api' ? inspect(role, objects, false) : inspectPortal(role, objects, revision),
    );
    if (
      migration &&
      objects.some((o) => o.kind === 'Deployment' && o.metadata.name === 'careflow-projection')
    )
      workloads.push(inspect('projection', objects, false));
    if (
      migration &&
      (requiresFileWorker(objects) ||
        objects.some((o) => o.kind === 'Deployment' && o.metadata.name === 'careflow-files'))
    )
      workloads.push(inspect('files', objects, false));
    if (migration) workloads.push(inspect(migration, objects, true));
    const target = expected?.release[key];
    const sync = s?.sync?.status ?? 'Unknown';
    const health = s?.health?.status ?? 'Unknown';
    const phase = s?.operationState?.phase ?? 'Unknown';
    const parity = expected
      ? Boolean(
          target &&
          revision === target.revision &&
          workloads.every(
            (w) =>
              w.image === target.digest &&
              w.running.length &&
              w.running.every((d) => d === target.digest),
          ),
        )
      : undefined;
    const ok = Boolean(
      revision &&
      sync === 'Synced' &&
      health === 'Healthy' &&
      phase === 'Succeeded' &&
      workloads.every((w) => w.ok && w.image === workloads[0].image) &&
      parity !== false,
    );
    return { key, application, sync, health, phase, revision, workloads, target, parity, ok };
  });
  return {
    main: expected?.main,
    components,
    ok: components.length > 0 && components.every((c) => c.ok),
  };
}
