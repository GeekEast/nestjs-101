// The reporter has no admission or release write access. Only send stable Git identities to DevLake.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { portals } from '../ci/components.mjs';
import { cluster } from './release-cluster.mjs';
import { publicReader } from './release-history.mjs';
import { rollout } from './release-trace.mjs';

const repo = 'GeekEast/nestjs-101';
const repoUrl = 'https://github.com/' + repo;
const endpoint = 'http://127.0.0.1:8080/plugins/webhook/connections';
const sha = /^[a-f0-9]{40}$/;
const positive = (n) => assert.ok(Number.isSafeInteger(n) && n > 0);
const seconds = (n) => assert.ok(Number.isSafeInteger(n) && n >= 0);

async function webhook(suffix = '', data) {
  const response = await globalThis.fetch(endpoint + suffix, {
    redirect: 'error',
    signal: globalThis.AbortSignal.timeout(10000),
    ...(data && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  });
  assert.ok(response.ok);
  const result = await response.json();
  assert.notEqual(result.success, false);
  return result.data ?? result;
}

export function changes(state, saved) {
  assert.equal(state.version, 1);
  assert.ok(Array.isArray(state.rows) && state.rows.length <= 150);
  const existing = new Map(saved.map((r) => [r.pin, r.observation]));
  return state.rows.filter((t) => {
    const previous = existing.get(t.pin);
    return (
      !previous ||
      (previous !== 'Healthy' &&
        (t.state === 'Healthy' || (previous === 'Unobserved' && t.state === 'Rejected')))
    );
  });
}

function pull(p, number, merge, baseRepoId) {
  assert.equal(p.number, number);
  assert.equal(p.merge_commit_sha, merge);
  assert.equal(p.base.ref, 'main');
  assert.equal(p.base.repo.full_name, repo);
  assert.ok(Date.parse(p.created_at) <= Date.parse(p.merged_at));
  assert.match(p.head.sha, sha);
  return {
    id: 'pr-' + number,
    pullRequestKey: number,
    displayTitle: 'PR #' + number,
    url: repoUrl + '/pull/' + number,
    status: 'MERGED',
    createdDate: new Date(p.created_at).toISOString(),
    mergedDate: new Date(p.merged_at).toISOString(),
    headCommitSha: p.head.sha,
    mergeCommitSha: merge,
    baseRepoId,
  };
}

export function facts(t, source, pin) {
  const { portal, revision } = t.evidence ?? {};
  const health = rollout(t.pin, t.source, t.digest, t.selected, t.evidence);
  assert.equal(health.state, t.state);
  assert.equal(pin.mergedDate, t.selected);
  const phases = [t.dispatch, t.queue, t.build ?? 0, t.push ?? 0, t.gate, t.other];
  phases.forEach(seconds);
  assert.equal(
    (Date.parse(t.selected) - Date.parse(source.mergedDate)) / 1000,
    phases.reduce((a, b) => a + b, 0),
  );
  if (t.evidence) {
    assert.equal(portal, t.portal);
    assert.equal(revision, t.source);
    if (t.failedAt) {
      assert.ok(Date.parse(t.failedAt) >= Date.parse(t.selected));
      if (t.state === 'Healthy') assert.ok(Date.parse(t.failedAt) <= Date.parse(t.healthyAt));
      else assert.equal(t.failedAt, t.evidence.failedAt);
    }
  }
  if (t.state === 'Healthy') {
    assert.equal(health.healthyAt, t.healthyAt);
    assert.equal(t.progress, health.progress);
    assert.equal(t.analysis, health.analysis);
    assert.equal(t.lead, (Date.parse(t.healthyAt) - Date.parse(source.mergedDate)) / 1000);
  } else {
    assert.ok(['Unobserved', 'Rejected'].includes(t.state) && !t.healthyAt && t.lead === null);
  }
  return [
    t.pin,
    t.portal,
    t.id,
    t.trigger,
    t.candidate,
    t.digest,
    t.attempts,
    t.dispatch,
    t.queue,
    t.build,
    t.push,
    t.gate,
    t.other,
    t.state,
    health.progress,
    health.analysis,
    t.source,
    health.migration,
    t.failedAt,
    ...['api', 'worker', 'relay', 'projection'].map((k) => health.ready?.[k]),
  ];
}

const insert = `INSERT INTO lab.phases
(pin,portal,run_id,trigger_kind,candidate,digest,attempts,dispatch,queue,build,push,gate,other,observation,progress,analysis,source,migration,failed_at,api_ready,worker_ready,relay_ready,projection_ready)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
ON CONFLICT(pin) DO UPDATE SET observation=excluded.observation, progress=excluded.progress, analysis=excluded.analysis,
migration=excluded.migration,failed_at=COALESCE(phases.failed_at,excluded.failed_at),
api_ready=excluded.api_ready,worker_ready=excluded.worker_ready,relay_ready=excluded.relay_ready,projection_ready=excluded.projection_ready
WHERE phases.observation<>'Healthy' AND phases.portal=excluded.portal AND phases.source=excluded.source
AND phases.run_id=excluded.run_id AND phases.digest=excluded.digest AND phases.candidate IS NOT DISTINCT FROM excluded.candidate`;

export async function sync(db, state, read = publicReader(), post = webhook) {
  const saved = await db.query(
    'SELECT pin, observation FROM lab.phases WHERE pin = ANY($1::text[])',
    [state.rows.map((t) => t.pin)],
  );
  const pending = changes(state, saved.rows);
  if (!pending.length) return { stored: 0, failed: 0 };
  const connections = await post();
  const closed = await read.api(
    'pulls?base=main&state=closed&sort=updated&direction=desc&per_page=100',
  );
  async function connection(name) {
    const matches = connections.filter((c) => c.name === name);
    assert.ok(matches.length <= 1);
    if (!matches.length) {
      const created = await post('', { name });
      connections.push({ name, id: created.id });
    }
    const { id } = connections.find((c) => c.name === name);
    positive(id);
    return id;
  }
  const history = await connection('github-history');
  async function lookup(number, commit) {
    const p = closed.find((p) => p.number === number) ?? (await read.api('pulls/' + number));
    return pull(p, number, commit, 'webhook:' + history);
  }
  let stored = 0,
    failed = 0;
  for (const t of pending.slice(0, 20)) {
    let step = 'validation';
    try {
      [t.pr, t.number, t.id, t.attempts].forEach(positive);
      if (t.portal === 'api') assert.equal(t.candidate, null);
      else assert.match(t.candidate, sha);
      for (const ref of [t.source, t.pin]) assert.match(ref, sha);
      assert.match(t.digest, /^sha256:[a-f0-9]{64}$/);
      assert.ok(
        (t.portal === 'api' || portals.includes(t.portal)) &&
          ['Manual', 'Push'].includes(t.trigger),
      );
      const source = await lookup(t.pr, t.source);
      const pin = await lookup(t.number, t.pin);
      const values = facts(t, source, pin);
      step = 'webhooks';
      for (const p of [source, pin]) await post('/' + history + '/pull_requests', p);
      if (t.state === 'Healthy') {
        const id = await connection(t.portal);
        const times = { startedDate: t.selected, finishedDate: t.healthyAt, result: 'SUCCESS' };
        await post('/' + id + '/deployments', {
          id: 'dev:' + t.portal + ':' + t.pin,
          name: t.portal,
          environment: 'DEVELOPMENT',
          ...times,
          deploymentCommits: [{ repoUrl, commitSha: t.source, ...times }],
        });
      }
      // Only checkpoint after every webhook and the report join have succeeded.
      step = 'checkpoint';
      await db.query('BEGIN');
      const written = await db.query(insert, values);
      assert.equal(written.rowCount, 1);
      const { rows } = await db.query(
        'SELECT observation,lead FROM public.release_trace WHERE pin=$1',
        [t.pin],
      );
      assert.deepEqual(rows, [{ observation: t.state, lead: t.lead }]);
      await db.query('COMMIT');
      stored++;
    } catch (error) {
      await db.query('ROLLBACK');
      failed++;
      console.error('Trace deferred', step, error.name, error.code ?? '');
    }
  }
  return { stored, failed };
}

// Publish one health record even during idle periods. A disconnected reporter ages out in Grafana.
export async function report(db, state, read, post) {
  const {
    rows: [{ cutoff }],
  } = await db.query("SELECT now()-interval '90 days' AS cutoff");
  const retained = state.rows.filter((t) => !(Date.parse(t.selected) < cutoff.getTime()));
  const result = await sync(db, { ...state, rows: retained }, read, post);
  const {
    rows: [{ count }],
  } = await db.query('SELECT lab.prune_history() AS count');
  const missing = state.runs.filter((r) => r.gaps?.length).length;
  const incomplete = retained.filter((r) => r.state === 'Unobserved').length;
  await db.query(
    `INSERT INTO lab.observer (singleton,reported,checked,api_checked,unavailable,missing,unobserved,github_error,history_gap,failed,removed)
    VALUES (true,now(),$1,$2,$3,$4,$5,$6,$7,$8,$9)
    ON CONFLICT(singleton) DO UPDATE SET reported=now(),checked=$1,api_checked=$2,unavailable=$3,
    missing=$4,unobserved=$5,github_error=$6,history_gap=$7,failed=$8,removed=observer.removed+$9`,
    [
      state.checkedAt,
      state.backend?.checkedAt,
      state.unavailable?.length ?? 0,
      missing,
      incomplete,
      !!state.githubUnavailable,
      !!(state.windowGap || state.backend?.windowGap),
      result.failed,
      count,
    ],
  );
  return result;
}

async function run() {
  const { Client } = await import('pg');
  const host = process.env.LAKE_HOST;
  assert.match(host, /^[a-z0-9.-]+\.ap-southeast-2\.rds\.amazonaws\.com$/);
  const ssl = {
    ca: readFileSync('/trust/global-bundle.pem', 'utf8'),
    rejectUnauthorized: true,
  };
  let wait = 60000;
  while (true) {
    const client = new Client({
      host,
      database: 'careflow_lake',
      user: 'careflow_trace',
      password: process.env.TRACE_PASSWORD,
      ssl,
      connectionTimeoutMillis: 10000,
      statement_timeout: 10000,
      query_timeout: 15000,
    });
    client.on('error', () => console.error('Trace database disconnected'));
    try {
      const cm = await cluster(
        '/api/v1/namespaces/careflow-dev-release/configmaps/release-history',
      );
      const state = JSON.parse(cm.data['history.json']);
      await client.connect();
      const result = await report(client, state);
      console.log('Release history', JSON.stringify({ ...result, checkedAt: state.checkedAt }));
      wait = result.failed ? Math.min(900000, wait * 2) : 60000;
    } catch (error) {
      console.error('Sync deferred', error.name, error.code ?? error.status ?? '');
      wait = error.code === '42P01' ? 60000 : Math.min(900000, wait * 2);
    } finally {
      await client.end().catch(() => {});
    }
    await delay(wait);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
