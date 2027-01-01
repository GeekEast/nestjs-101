// Run explicitly after building test and the clinician portal. See docs/labs/inbox-performance.md.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { percentiles } from './ci/timings.mjs';

const warmup = 4;
const samples = 40;
const search = { limit: 25, status: 'active' };

export async function measure(probe) {
  const elapsed = {};
  let keys;
  for (let i = -warmup; i < samples; i++) {
    const clocks = await probe();
    keys ??= Object.keys(clocks);
    assert(keys.length, 'Missing clock');
    assert.deepEqual(Object.keys(clocks), keys);
    for (const [name, ms] of Object.entries(clocks)) {
      assert(Number.isFinite(ms) && ms >= 0, 'Invalid duration');
      if (i >= 0) (elapsed[name] ??= []).push(ms);
    }
  }
  return Object.fromEntries(
    Object.entries(elapsed).map(([name, values]) => {
      assert.equal(values.length, samples);
      return [name, percentiles(values)];
    }),
  );
}

// Keep the plan shape and work counters. PostgreSQL predicates can include bound values.
export function planShape(node) {
  return {
    type: node['Node Type'],
    relation: node['Relation Name'] ?? node['CTE Name'],
    rows: node['Actual Rows'],
    loops: node['Actual Loops'],
    removed: node['Rows Removed by Filter'],
    sort: node['Sort Method'],
    hits: node['Shared Hit Blocks'],
    reads: node['Shared Read Blocks'],
    tempRead: node['Temp Read Blocks'],
    tempWritten: node['Temp Written Blocks'],
    children: node.Plans?.map(planShape),
  };
}

export function checkBoard(board, total, expected) {
  assert.equal(board.total, total);
  assert.equal(board.unread, total);
  assert.equal(board.overdue, 0);
  assert.equal(board.items.length, search.limit);
  assert.deepEqual(
    board.items.map((item) => item.title),
    expected,
  );
}

async function seed(db, visit, first, total) {
  // Match CNT-001's dense history. Fixed-width titles and tied timestamps exercise the UUID tie-break.
  await db.query(
    `INSERT INTO care_items(id,clinic,visit,kind,title,state,revision,updated_at)
     SELECT ('00000000-0000-4000-8000-'||lpad(to_hex(i),12,'0'))::uuid, 'north', $1, 'message',
            'Synthetic '||lpad(i::text,5,'0'), 'open', 1,
            '2099-01-03 00:00:00Z'::timestamptz + (i%3)*interval '1 microsecond'
     FROM generate_series($2::int,$3::int) AS s(i)`,
    [visit, first, total],
  );
  await db.query('ANALYZE');
  const rows = await db.query(
    'SELECT title FROM care_items ORDER BY updated_at DESC, id LIMIT 50',
  );
  return rows.map((r) => r.title);
}

async function probePage(c, headers, total, titles, after) {
  const url = (await c.app.getUrl()) + '/continuity/board/search';
  const body = JSON.stringify({ ...search, after });
  async function request() {
    const start = performance.now();
    const response = await globalThis.fetch(url, {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    const ms = performance.now() - start;
    assert.equal(response.status, 200);
    const board = JSON.parse(bytes.toString());
    checkBoard(board, total, titles);
    assert(board.next, 'Expected another page');
    return { ms, bytes: bytes.length, next: board.next };
  }

  // Observe one authenticated read on this fixture's Nest DataSource, outside all timers.
  const logger = c.app.get(c.db.constructor).logger;
  const original = logger.logQuery;
  const statements = [];
  logger.logQuery = (sql, args) => {
    if (/^WITH allowed AS/i.test(sql.trim()) && sql.includes('FROM care_items i'))
      statements.push({ sql, args });
  };
  let initial;
  try {
    initial = await request();
  } finally {
    logger.logQuery = original;
  }
  assert.equal(statements.length, 1, 'Expected the board SELECT from BoardHandler');
  const [{ sql, args }] = statements;
  const { postgresMs } = await measure(async () => {
    const start = performance.now();
    const [board] = await c.db.query(sql, args);
    const postgresMs = performance.now() - start;
    // SQL fetches a lookahead row. Only the HTTP response trims it.
    assert.equal(board.items.length, search.limit + 1);
    checkBoard({ ...board, items: board.items.slice(0, search.limit) }, total, titles);
    return { postgresMs };
  });
  const [row] = await c.db.query(
    'EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, FORMAT JSON) ' + sql,
    args,
  );
  const plan = planShape(row['QUERY PLAN'][0].Plan);
  const { apiMs } = await measure(async () => {
    const result = await request();
    assert.equal(result.bytes, initial.bytes);
    assert.equal(result.next, initial.next);
    return { apiMs: result.ms };
  });
  return { after: initial.next, stats: { postgresMs, apiMs, bodyBytes: initial.bytes, plan } };
}

async function run() {
  const { clinic, startConsultation } = await import('../test/dist/clinic.js');
  const { openPortal } = await import('../apps/web/test/inbox-lab.mjs');
  let cleanup;
  try {
    const c = await clinic({ after: (fn) => (cleanup = fn) }, 'care');
    const visit = await startConsultation(
      c,
      await c.staff('doctor'),
      await c.patient(),
      '2099-01-02T00:00:00Z',
    );
    await visit.complete();
    await c.app.listen(0, '127.0.0.1');
    const portal = await openPortal(c);
    const headers = {
      'x-careflow-portal': 'clinician',
      'content-type': 'application/json',
      'x-clinic': 'north',
    };
    const login = await c.http
      .post('/auth/session')
      .set('x-careflow-portal', 'clinician')
      .send({ handle: 'doctor', password: c.config.passwords.doctor })
      .expect(201);
    headers.cookie = login.headers['set-cookie'][0].split(';')[0];
    const report = {
      started: new Date().toISOString(),
      revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
      node: process.version,
      platform: process.platform + '-' + process.arch,
      chromium: portal.version,
      postgres: (await c.db.query('SHOW server_version'))[0].server_version,
      warmup,
      samples,
      search,
      workloads: [],
    };
    let first = 1;
    for (const total of [1000, 10000]) {
      const titles = await seed(c.db, visit.id, first, total);
      first = total + 1;
      const one = await probePage(c, headers, total, titles.slice(0, 25));
      const two = await probePage(c, headers, total, titles.slice(25), one.after);
      const browser = [];
      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 390, height: 844 },
      ]) {
        browser.push(
          await portal.exercise({ viewport, total, titles, search, after: one.after, measure }),
        );
      }
      report.workloads.push({ total, first: one.stats, next: two.stats, browser });
      console.log('Verified both pages at', total, 'items');
    }
    return report;
  } finally {
    await cleanup?.();
  }
}

if (import.meta.main) {
  const report = await run();
  await mkdir('.local/bench', { recursive: true });
  const file = '.local/bench/inbox-' + report.started.replaceAll(':', '-') + '.json';
  await writeFile(file, JSON.stringify(report, null, 2) + '\n');
  for (const run of report.workloads) {
    console.log(run.total, 'items, p95 milliseconds');
    console.table(
      ['first', 'next'].map((page) => ({
        page,
        sql: run[page].postgresMs.p95.toFixed(1),
        api: run[page].apiMs.p95.toFixed(1),
        bytes: run[page].bodyBytes,
        ...Object.fromEntries(
          run.browser.map((b) => [
            b.viewport.width + 'px',
            (page === 'first' ? b.previousMs : b.nextMs).p95.toFixed(1),
          ]),
        ),
      })),
    );
  }
  console.log('Saved', file);
}
