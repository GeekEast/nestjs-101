// Read-only reconstruction. Keep source, candidate and selected Git revisions separate.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { portals } from '../ci/components.mjs';
import { jobsOf } from '../ci/timings.mjs';
import { git, targets, validateBase } from './dev-pins.mjs';
import { pullRequests } from './devlake-github.mjs';

const repo = 'GeekEast/nestjs-101';
const api = (path, fields) =>
  JSON.parse(
    execFileSync('gh', ['api', 'repos/' + repo + '/' + path, '--jq', fields], {
      encoding: 'utf8',
    }),
  );
const positive = (n) => assert.ok(Number.isSafeInteger(n) && n > 0);
const ms = Date.parse;
function seconds(a, b) {
  const s = (ms(b) - ms(a)) / 1000;
  assert.ok(s >= 0, 'Missing or reversed trace clocks');
  return s;
}

export function rollout(pin, revision, digest, when, observation) {
  if (!observation) return { state: 'Unobserved' };
  const o = observation;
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
  const prefix = 'portals (' + portal + ') / ';
  const own = jobs.filter((j) => j.name.startsWith(prefix) && j.conclusion === 'success');
  const job = (name) => {
    const matches = own.filter((j) => j.name === prefix + name);
    assert.equal(matches.length, 1, 'Missing or ambiguous ' + prefix + name);
    const [j] = matches;
    assert.ok(j.run_id === run.id && j.run_attempt === 1 && j.head_sha === run.head_sha);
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
    const observe = job(attempt + ' / observe');
    const propose = job(attempt + ' / propose');
    add('queue', observe, true);
    add('gate', step(observe, 'Wait outside the shared promotion queue'));
    windows.push(spans.at(-1));
    add('queue', propose, true);
    const merge = step(propose, 'Validate and merge the exact promotion');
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

export function candidates(portal, pin, parent, windows, read = git) {
  const records = read(
    'log',
    '--format=%H %ct',
    '--since=' + windows[0].from,
    '--until=' + windows.at(-1).to,
    'origin/dev-candidates/' + portal,
  )
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash, stamp] = line.split(' ');
      assert.match(hash, /^[a-f0-9]{40}$/);
      return { hash, time: Number(stamp) * 1000 };
    });
  const matches = windows.map(({ from, to }) => {
    const found = records.filter((c) => c.time >= ms(from) && c.time <= ms(to));
    assert.equal(found.length, 1, 'Expected one candidate per gate. Fetch the portal branch.');
    const { hash } = found[0];
    const {
      portal: name,
      base,
      candidate,
    } = JSON.parse(read('show', hash + ':candidate.json'));
    assert.equal(name, portal);
    assert.equal(candidate.revision, pin.revision);
    assert.equal(candidate.digest, pin.digest);
    assert.match(base, /^[a-f0-9]{40}$/);
    assert.deepEqual(JSON.parse(read('show', base + ':' + targets.api.file)), candidate.api);
    return { hash, base };
  });
  assert.equal(new Set(matches.map((c) => c.hash)).size, windows.length);
  assert.equal(matches.at(-1).base, parent);
  return matches.at(-1).hash;
}

export async function collectTraces(inputs) {
  const pulls = new Map();
  function pull(number) {
    positive(number);
    if (!pulls.has(number)) {
      const raw = api(
        'pulls/' + number,
        '{number,created_at,merged_at,head:{sha:.head.sha},merge_commit_sha,base:.base.ref}',
      );
      assert.equal(raw.number, number);
      assert.equal(raw.base, 'main');
      const [p] = pullRequests([raw], () => '');
      assert.ok(p, 'Trace needs a merged PR');
      pulls.set(number, p);
    }
    return pulls.get(number);
  }
  const traces = [];
  const seen = new Set();
  for (const { run: id, pr, pins, observations = {} } of inputs) {
    positive(id);
    const run = api(
      'actions/runs/' + id,
      '{id,path,run_attempt,head_sha,head_branch,event,created_at,conclusion}',
    );
    const source = pull(pr);
    assert.ok(
      run.id === id &&
        run.path === '.github/workflows/publish-web.yml' &&
        run.run_attempt === 1 &&
        run.head_branch === 'main' &&
        ['push', 'workflow_dispatch'].includes(run.event),
    );
    assert.equal(run.head_sha, source.mergeCommitSha);
    const jobs = await jobsOf(run);
    for (const [portal, number] of Object.entries(pins)) {
      assert.ok(portals.includes(portal));
      const selection = pull(number);
      const pin = selection.mergeCommitSha;
      assert.ok(!seen.has(pin), 'Duplicate promotion');
      seen.add(pin);
      const file = targets[portal].file;
      const parents = git('show', '-s', '--format=%P', pin).split(' ');
      assert.equal(parents.length, 2, 'Expected a two-parent promotion merge');
      const [parent, head] = parents;
      assert.equal(head, selection.headCommitSha);
      assert.equal(git('diff', '--no-renames', '--name-only', '-z', parent, pin), file + '\0');
      const image = JSON.parse(git('show', pin + ':' + file));
      assert.equal(image.revision, run.head_sha);
      assert.match(image.digest, /^sha256:[a-f0-9]{64}$/);
      validateBase(portal, run.head_sha, parent);
      const { windows, ...parts } = stages(run, jobs, portal, selection.mergedDate);
      const candidate = candidates(portal, image, parent, windows);
      const health = rollout(
        pin,
        image.revision,
        image.digest,
        selection.mergedDate,
        observations[portal],
      );
      traces.push({
        pr,
        portal,
        id,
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
      });
    }
  }
  assert.ok(traces.length > 0);
  return { pulls: [...pulls.values()], traces };
}
