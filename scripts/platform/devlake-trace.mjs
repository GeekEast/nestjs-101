// Read-only reconstruction. Keep source, candidate and selected Git revisions separate.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { portals } from '../ci/components.mjs';
import { stages, traceRow } from './release-trace.mjs';
export { stages, rollout } from './release-trace.mjs';
import { git, targets, validateBase } from './dev-pins.mjs';
import { pullRequests } from './devlake-github.mjs';

const repo = 'GeekEast/nestjs-101';
const api = (path, fields) =>
  JSON.parse(
    execFileSync('gh', ['api', 'repos/' + repo + '/' + path, '--jq', fields], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    }),
  );
const positive = (n) => assert.ok(Number.isSafeInteger(n) && n > 0);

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
    const found = records.filter((c) => c.time >= Date.parse(from) && c.time <= Date.parse(to));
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
  const attempts = new Map();
  for (const { run: id, pr, pins, observations = {}, attempt } of inputs) {
    positive(id);
    const run = api(
      'actions/runs/' + id,
      '{id,path,run_attempt,head_sha,head_branch,event,created_at,conclusion}',
    );
    const source = pull(pr);
    assert.ok(
      run.id === id &&
        run.path ===
          (Object.hasOwn(pins, 'api')
            ? '.github/workflows/publish-cloud.yml'
            : '.github/workflows/publish-web.yml') &&
        Number.isSafeInteger(run.run_attempt) &&
        run.run_attempt > 0 &&
        run.head_branch === 'main' &&
        ['push', 'workflow_dispatch'].includes(run.event),
    );
    assert.equal(run.head_sha, source.mergeCommitSha);
    run.run_attempt = attempt ?? run.run_attempt;
    positive(run.run_attempt);
    const path = 'actions/runs/' + id + '/attempts/' + run.run_attempt + '/jobs?per_page=100';
    if (!attempts.has(path)) attempts.set(path, api(path, '.jobs'));
    const jobs = attempts.get(path);
    for (const [portal, number] of Object.entries(pins)) {
      assert.ok(portal === 'api' || portals.includes(portal));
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
      const timing = stages(run, jobs, portal, selection.mergedDate);
      const candidate =
        portal === 'api' ? null : candidates(portal, image, parent, timing.windows);
      traces.push(
        traceRow(
          run,
          source,
          portal,
          selection,
          image,
          candidate,
          timing,
          observations[portal],
        ),
      );
    }
  }
  assert.ok(traces.length > 0);
  return { pulls: [...pulls.values()], traces };
}
