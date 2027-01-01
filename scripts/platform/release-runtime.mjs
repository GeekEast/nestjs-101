const hash = /^[a-f0-9]{40}$/;
const digest = /sha256:[a-f0-9]{64}$/;
const sha = (value) => (typeof value === 'string' ? (value.match(digest)?.[0] ?? null) : null);

function inspect(role, objects, migration) {
  const name = 'careflow-' + role;
  const controller = objects.find(
    (o) => o.kind === (migration ? 'Job' : 'Deployment') && o.metadata.name === name,
  );
  const status = controller?.status ?? {};
  const desired = migration ? 1 : (controller?.spec.replicas ?? 0);
  const ready = (migration ? status.succeeded : status.readyReplicas) ?? 0;
  const image = sha(controller?.spec.template.spec.containers[0].image);
  const pods = objects.filter(
    (o) =>
      o.kind === 'Pod' &&
      o.metadata.name.startsWith(name + '-') &&
      !o.metadata.deletionTimestamp,
  );
  const containers = pods.map((p) => p.status?.containerStatuses?.[0]);
  const running = containers.map((c) => sha(c?.imageID));
  const rollout = migration
    ? status.conditions?.some((c) => c.type === 'Complete' && c.status === 'True')
    : status.observedGeneration === controller?.metadata.generation &&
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

export function summarize(releases, objects, applications, expected) {
  const components = Object.entries(releases).map(([key, definition]) => {
    const { application, deployments, migration } = definition;
    const s = applications.find((a) => a.metadata.name === application)?.status;
    const revision = hash.test(s?.sync?.revision) ? s.sync.revision : null;
    const workloads = deployments.map((role) => inspect(role, objects, false));
    if (
      migration &&
      objects.some((o) => o.kind === 'Deployment' && o.metadata.name === 'careflow-projection')
    )
      workloads.push(inspect('projection', objects, false));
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
