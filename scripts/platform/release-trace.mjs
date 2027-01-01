// The offline Git replay and continuous observer must report the same clocks.
import assert from 'node:assert/strict';
const ms = Date.parse;
function seconds(a, b) {
  const s = (ms(b) - ms(a)) / 1000;
  assert.ok(s >= 0, 'Missing or reversed trace clocks');
  return s;
}

export function rollout(pin, revision, digest, when, observation) {
  if (!observation) return { state: 'Unobserved' };
  const o = observation;
  if (o.portal === 'api') {
    if (
      o.pin !== pin ||
      o.revision !== revision ||
      o.digest !== digest ||
      !(ms(o.progressingAt) >= ms(when))
    )
      return { state: 'Unverified' };
    if (o.analysis === 'Failed' && ms(o.failedAt) >= ms(o.progressingAt) && !o.healthyAt)
      return { state: 'Rejected' };
    if (
      o.analysis !== 'Successful' ||
      o.ok !== true ||
      o.parity !== true ||
      o.sync !== 'Synced' ||
      o.health !== 'Healthy' ||
      o.phase !== 'Succeeded' ||
      !['api', 'worker', 'relay'].every((k) => o.ready?.[k]) ||
      !(ms(o.migrationEnd) >= ms(o.progressingAt))
    )
      return { state: 'Unverified' };
    const clocks = [o.syncedAt, ...Object.values(o.ready)].map(ms);
    if (
      !clocks.every((t) => t >= ms(o.migrationEnd)) ||
      Math.max(...clocks) !== ms(o.healthyAt)
    )
      return { state: 'Unverified' };
    return {
      state: 'Healthy',
      progress: seconds(when, o.migrationEnd),
      analysis: seconds(o.migrationEnd, o.healthyAt),
      migration: seconds(o.progressingAt, o.migrationEnd),
      ready: Object.fromEntries(
        Object.entries(o.ready).map(([name, at]) => [name, seconds(o.migrationEnd, at)]),
      ),
      healthyAt: o.healthyAt,
    };
  }
  if (
    o.pin === pin &&
    o.revision === revision &&
    o.digest === digest &&
    ['Failed', 'Error'].includes(o.analysis) &&
    ms(o.progressingAt) >= ms(when) &&
    !o.healthyAt
  )
    return { state: 'Rejected' };
  if (
    o.pin !== pin ||
    o.revision !== revision ||
    o.digest !== digest ||
    o.sync !== 'Synced' ||
    o.health !== 'Healthy' ||
    o.phase !== 'Succeeded' ||
    o.ok !== true ||
    o.parity !== true ||
    o.analysis !== 'Successful' ||
    typeof o.target !== 'string' ||
    !/^[a-z0-9]+$/.test(o.target) ||
    !Number.isFinite(ms(o.progressingAt)) ||
    !Number.isFinite(ms(o.healthyAt)) ||
    o.target !== o.active
  )
    return { state: 'Unverified' };
  const progress = seconds(when, o.progressingAt);
  const analysis = seconds(o.progressingAt, o.healthyAt);
  return {
    state: 'Healthy',
    progress,
    analysis,
    healthyAt: new Date(o.healthyAt).toISOString(),
  };
}

// Only selected portal jobs count. Multiple peer merges can invalidate the first two proposals.
export function stages(run, jobs, portal, mergedDate) {
  const api = portal === 'api';
  const prefix = api ? '' : 'portals (' + portal + ') / ';
  const own = jobs.filter((j) => j.name.startsWith(prefix) && j.conclusion === 'success');
  const job = (name) => {
    const matches = own.filter((j) => j.name === prefix + name);
    assert.equal(matches.length, 1, 'Missing or ambiguous ' + prefix + name);
    const [j] = matches;
    assert.ok(
      j.run_id === run.id &&
        j.run_attempt === (run.run_attempt ?? 1) &&
        j.head_sha === run.head_sha,
    );
    return j;
  };
  const step = (j, name) => j.steps.find((s) => s.name === name && s.conclusion === 'success');
  const publish = job('publish');
  const imageSteps = [
    'Build once from the reviewed commit',
    'Publish immutable tag and report digest',
  ];
  const [build, push] = imageSteps.map((name) => step(publish, name));
  const spans = [];
  function add(type, item, queued = false) {
    assert.ok(item, 'Missing ' + type + ' evidence');
    const from = queued ? item.created_at : item.started_at;
    const to = queued ? item.started_at : item.completed_at;
    const previous = spans.at(-1)?.to ?? run.created_at;
    seconds(previous, from);
    spans.push({ type, from, to, seconds: seconds(from, to) });
  }
  add('queue', publish, true);
  if (build || push) {
    add('build', build);
    add('push', push);
  } else {
    assert.ok(
      imageSteps.every((name) =>
        publish.steps.some((s) => s.name === name && s.conclusion === 'skipped'),
      ),
      'Missing build evidence',
    );
  }
  const windows = [];
  for (const attempt of ['admit', 'retry', 'last']) {
    if (!api) {
      const observe = job(attempt + ' / observe');
      add('queue', observe, true);
      add('gate', step(observe, 'Wait outside the shared promotion queue'));
      windows.push(spans.at(-1));
    }
    const propose = job(
      api && attempt === 'admit' && own.some((j) => j.name === 'propose')
        ? 'propose'
        : attempt + ' / propose',
    );
    add('queue', propose, true);
    const merge = step(propose, 'Validate and merge the exact promotion');
    if (api) windows.push({ from: propose.started_at, to: propose.completed_at });
    if (!merge) continue;

    seconds(propose.started_at, merge.started_at);
    seconds(merge.started_at, mergedDate);
    seconds(mergedDate, merge.completed_at);
    const sum = (type) =>
      spans.filter((s) => s.type === type).reduce((n, s) => n + s.seconds, 0);
    return {
      windows,
      queue: sum('queue'),
      build: build ? sum('build') : null,
      push: push ? sum('push') : null,
      gate: sum('gate'),
      other: seconds(run.created_at, mergedDate) - spans.reduce((n, s) => n + s.seconds, 0),
    };
  }
  throw Error('No exact promotion step');
}

export function traceRow(
  run,
  source,
  portal,
  selection,
  image,
  candidate,
  timing,
  observation,
) {
  const { windows, ...parts } = timing;
  const { pullRequestKey: number, mergeCommitSha: pin } = selection;
  const { id } = run;
  const pr = source.pullRequestKey;
  if (observation?.portal || (portal === 'api' && observation))
    assert.equal(observation.portal, portal);
  const health = rollout(pin, image.revision, image.digest, selection.mergedDate, observation);
  return {
    pr,
    portal,
    id,
    attempt: run.run_attempt,
    trigger: run.event === 'push' ? 'Push' : 'Manual',
    source: run.head_sha,
    number,
    pin,
    candidate,
    digest: image.digest,
    attempts: windows.length,
    dispatch: seconds(source.mergedDate, run.created_at),
    ...parts,
    ...health,
    selected: selection.mergedDate,
    lead: health.healthyAt ? seconds(source.mergedDate, health.healthyAt) : null,
  };
}
