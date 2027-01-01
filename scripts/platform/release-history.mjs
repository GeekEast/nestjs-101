// Read the public repository as data. Never check out a branch or execute workflow output.
import assert from 'node:assert/strict';
import { URLSearchParams } from 'node:url';
import { portals } from '../ci/components.mjs';
import { targets } from './dev-pins.mjs';
import { stages, traceRow, rollout } from './release-trace.mjs';

const repository = 'GeekEast/nestjs-101';
const sha = /^[0-9a-f]{40}$/;
const ms = Date.parse;
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const one = (xs) => {
  assert.equal(xs.length, 1, 'Missing or ambiguous release evidence');
  return xs[0];
};

export function publicReader() {
  const cache = new Map();
  async function get(url) {
    const response = await globalThis.fetch(url, {
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(12000),
    });
    if (!response.ok)
      throw Object.assign(Error('Public read failed'), { status: response.status });
    return response.json();
  }
  function read(url) {
    if (!cache.has(url)) cache.set(url, get(url));
    return cache.get(url);
  }
  return {
    api: (path) => read('https://api.github.com/repos/' + repository + '/' + path),
    raw: (id, path) => {
      assert.match(id, sha);
      return read('https://raw.githubusercontent.com/' + repository + '/' + id + '/' + path);
    },
  };
}

function pull(p) {
  assert.ok(
    positive(p.number) && p.base.ref === 'main' && p.base.repo.full_name === repository,
  );
  assert.match(p.merge_commit_sha, sha);
  assert.match(p.head.sha, sha);
  assert.ok(ms(p.created_at) <= ms(p.merged_at));
  return {
    pullRequestKey: p.number,
    mergeCommitSha: p.merge_commit_sha,
    mergedDate: new Date(p.merged_at).toISOString(),
  };
}

async function selection(read, portal, p, source) {
  const id = p.merge_commit_sha;
  assert.match(id, sha);
  const { parents, files, sha: commit } = await read.api('commits/' + id);
  assert.equal(commit, id);
  assert.equal(parents.length, 2);
  assert.equal(parents[1].sha, p.head.sha);
  const file = one(files);
  assert.equal(file.filename, targets[portal].file);
  assert.equal(file.status, 'modified');
  const image = await read.raw(id, file.filename);
  assert.equal(image.revision, source);
  assert.match(image.digest, /^sha256:[0-9a-f]{64}$/);
  // Walk only sibling promotions back to the build, including changes reverted later.
  let base = parents[0].sha;
  for (let depth = 0; base !== source; depth++) {
    assert.ok(depth < 6);
    assert.match(base, sha);
    const peer = await read.api('commits/' + base);
    assert.equal(peer.sha, base);
    const change = one(peer.files);
    assert.ok(
      change.status === 'modified' &&
        Object.keys(targets).some((k) => k !== portal && targets[k].file === change.filename),
    );
    base = peer.parents[0].sha;
  }
  return { image, parent: parents[0].sha };
}

async function candidate(read, portal, image, parent, windows) {
  const range = new URLSearchParams({
    sha: 'dev-candidates/' + portal,
    since: windows[0].from,
    until: windows.at(-1).to,
    per_page: '100',
  });
  const rows = await read.api('commits?' + range);
  assert.ok(rows.length < 100);
  const hashes = new Set();
  let last;
  for (const { from, to } of windows) {
    const { sha: id } = one(
      rows.filter((c) => {
        const t = ms(c.commit.committer.date);
        return t >= ms(from) && t <= ms(to);
      }),
    );
    assert.match(id, sha);
    const c = await read.raw(id, 'candidate.json');
    assert.equal(c.portal, portal);
    assert.equal(c.candidate.revision, image.revision);
    assert.equal(c.candidate.digest, image.digest);
    assert.match(c.base, sha);
    assert.deepEqual(c.candidate.api, await read.raw(c.base, targets.api.file));
    hashes.add(id);
    last = { id, base: c.base };
  }
  assert.equal(hashes.size, windows.length);
  assert.equal(last.base, parent);
  return last.id;
}

export async function publication(read, run) {
  assert.ok(positive(run.id) && positive(run.run_attempt));
  assert.match(run.head_sha, sha);
  assert.ok(
    run.head_branch === 'main' &&
      ['.github/workflows/publish-web.yml', '.github/workflows/publish-cloud.yml'].includes(
        run.path,
      ) &&
      ['push', 'workflow_dispatch'].includes(run.event),
  );
  const { jobs, total_count: count } = await read.api(
    'actions/runs/' + run.id + '/attempts/' + run.run_attempt + '/jobs?per_page=100',
  );
  assert.ok(count === jobs.length && jobs.length > 0);
  const merged = jobs.filter((j) =>
    j.steps?.some(
      (s) => s.name === 'Validate and merge the exact promotion' && s.conclusion === 'success',
    ),
  );
  const rows = [];
  const gaps = [];
  if (merged.length) {
    const closed = await read.api(
      'pulls?base=main&state=closed&sort=updated&direction=desc&per_page=100',
    );
    const pulls = closed.filter((p) => p.merged_at);
    const source = pull(one(pulls.filter((p) => p.merge_commit_sha === run.head_sha)));
    for (const job of merged) {
      const portal = run.path.endsWith('/publish-cloud.yml')
        ? 'api'
        : one(portals.filter((k) => job.name.startsWith('portals (' + k + ') / ')));
      try {
        const merge = one(
          job.steps.filter(
            (s) =>
              s.name === 'Validate and merge the exact promotion' && s.conclusion === 'success',
          ),
        );
        const p = one(
          pulls.filter(
            (p) =>
              p.head.ref === targets[portal].branch &&
              p.head.repo?.full_name === repository &&
              ms(merge.started_at) <= ms(p.merged_at) &&
              ms(p.merged_at) <= ms(merge.completed_at),
          ),
        );
        const pin = pull(p);
        const timing = stages(run, jobs, portal, pin.mergedDate);
        const { image, parent } = await selection(read, portal, p, run.head_sha);
        const hash =
          portal === 'api'
            ? null
            : await candidate(read, portal, image, parent, timing.windows);
        rows.push(traceRow(run, source, portal, pin, image, hash, timing));
      } catch {
        gaps.push(portal);
      }
    }
  }
  if (
    !merged.length &&
    jobs.some(
      (j) =>
        (j.name === 'propose' || j.name.endsWith(' / propose')) && j.conclusion === 'success',
    )
  ) {
    assert.ok(
      jobs.some((j) =>
        j.steps?.some((s) => s.name === 'Validate and merge the exact promotion'),
      ),
      'Unknown promotion steps',
    );
  }
  return { rows, gaps };
}

// Fast runtime snapshots and slower GitHub reads can arrive in either order.
export function reconcileTraces(state) {
  for (const row of state.rows) {
    if (row.state === 'Healthy') continue;
    const next = state.rows
      .filter((t) => t.portal === row.portal && ms(t.selected) > ms(row.selected))
      .at(-1);
    const matches = state.samples.filter(
      (s) =>
        s.portal === row.portal &&
        s.revision === row.source &&
        s.digest === row.digest &&
        ms(s.progressingAt) >= ms(row.selected) &&
        (!next || ms(s.progressingAt) < ms(next.selected)),
    );
    // A retry on the same pin can recover. Preserve the original rejection.
    const rejected = matches.findLast((s) => s.analysis !== 'Successful');
    if (rejected?.failedAt) row.failedAt ??= rejected.failedAt;
    const o =
      matches.find(
        (s) =>
          s.analysis === 'Successful' && (!row.failedAt || ms(s.healthyAt) >= ms(row.failedAt)),
      ) ?? rejected;
    if (!o) continue;
    if (o.analysis !== 'Successful') {
      row.state = 'Rejected';
      row.evidence = { ...o, pin: row.pin };
      continue;
    }
    const evidence = { ...o, pin: row.pin };
    const health = rollout(row.pin, row.source, row.digest, row.selected, evidence);
    if (health.state === 'Healthy')
      Object.assign(row, health, {
        evidence,
        lead:
          row.dispatch +
          row.queue +
          row.build +
          row.push +
          row.gate +
          row.other +
          health.progress +
          health.analysis,
      });
  }
}

export function recordSample(state, sample) {
  if (!sample) return;
  const key = (s) => [s.portal, s.revision, s.digest, s.progressingAt, s.analysis].join('/');
  if (!state.samples.some((s) => key(s) === key(sample))) state.samples.unshift(sample);
  state.samples.length = Math.min(150, state.samples.length);
}

export async function discover(state, read = publicReader(), now = Date.now()) {
  // Independent cursors. The last API release may predate the first portal observation.
  state.backend ??= {};
  const feeds = [['publish-web', state]];
  // Reserve public API quota for job and commit evidence. Speed up when a new image appears.
  const latest = state.samples?.find((s) => s.portal === 'api');
  const known =
    !latest ||
    state.rows.some(
      (r) => r.portal === 'api' && r.source === latest.revision && r.digest === latest.digest,
    );
  if (!known || !state.backend.checkedAt || now - ms(state.backend.checkedAt) >= 360000)
    feeds.push(['publish-cloud', state.backend]);
  const failures = [];
  for (const [workflow, cursor] of feeds) {
    try {
      await feed(state, read, now, workflow, cursor);
    } catch {
      failures.push(workflow);
    }
  }
  if (failures.length) throw Error('Incomplete discovery: ' + failures.join(', '));
}
async function feed(state, read, now, workflow, cursor) {
  const { workflow_runs: runs } = await read.api(
    'actions/workflows/' + workflow + '.yml/runs?branch=main&per_page=50',
  );
  const valid = runs.filter(
    (r) =>
      positive(r.id) &&
      positive(r.run_attempt) &&
      ['push', 'workflow_dispatch'].includes(r.event) &&
      r.head_branch === 'main' &&
      r.path === '.github/workflows/' + workflow + '.yml',
  );
  if (!valid.length) {
    cursor.checkedAt = new Date(now).toISOString();
    return;
  }
  // Bootstrap the latest completed release and any concurrent in-flight ones.
  cursor.since ??=
    valid.find((r) => r.status === 'completed' && r.conclusion === 'success')?.created_at ??
    valid[0].created_at;
  if (valid.length === 50 && ms(valid.at(-1).created_at) > ms(cursor.checkedAt ?? cursor.since))
    cursor.windowGap = true;
  let budget = 3;
  for (const r of valid) {
    if (r.status !== 'completed' || ms(r.created_at) < ms(cursor.since)) continue;
    const prior = state.runs.find((x) => x.id === r.id && x.attempt === r.run_attempt);
    if (prior && (!prior.retryAt || ms(prior.retryAt) > now)) continue;
    if (budget === 0) break;
    budget--;
    const entry = {
      id: r.id,
      attempt: r.run_attempt,
      outcome: r.conclusion,
      created: r.created_at,
    };
    try {
      const { rows, gaps } = await publication(read, r);
      for (const row of rows) {
        if (!state.rows.some((t) => t.pin === row.pin)) state.rows.push(row);
      }
      entry.gaps = gaps;
    } catch {
      entry.gaps = ['metadata'];
    }
    if (entry.gaps.length) {
      entry.failures = (prior?.failures ?? 0) + 1;
      entry.retryAt = new Date(
        now + Math.min(60, 3 * 2 ** Math.min(5, entry.failures - 1)) * 60000,
      ).toISOString();
    }
    if (prior) Object.assign(prior, { retryAt: undefined }, entry);
    else state.runs.push(entry);
  }
  state.runs = state.runs
    .sort((a, b) => ms(b.created) - ms(a.created) || b.attempt - a.attempt)
    .slice(0, 100);
  state.rows = state.rows.sort((a, b) => ms(b.selected) - ms(a.selected)).slice(0, 150);
  cursor.checkedAt = new Date(now).toISOString();
}
