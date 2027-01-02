// Run explicitly after building test and the clinician portal. See docs/labs/inbox-performance.md.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { percentiles } from './ci/timings.mjs';
import { assess, render } from './ci/inbox-report.mjs';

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

export function checkBoard(board, total, expected, unread = total) {
  assert.equal(board.total, total);
  assert.equal(board.unread, unread);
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

async function probePage(c, headers, total, titles, after, unread = total) {
  const url = (await c.app.getUrl()) + '/continuity/board/search';
  const body = JSON.stringify({ ...search, after });
  async function request() {
    const start = performance.now();
    const response = await globalThis.fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: globalThis.AbortSignal.timeout(10000),
      redirect: 'error',
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    const ms = performance.now() - start;
    assert.equal(response.status, 200);
    const board = JSON.parse(bytes.toString());
    checkBoard(board, total, titles, unread);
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
  const timeSql = async (statement) =>
    measure(async () => {
      const start = performance.now();
      const [board] = await c.db.query(statement, args);
      const postgresMs = performance.now() - start;
      // SQL fetches a lookahead row. Only the HTTP response trims it.
      assert.equal(board.items.length, search.limit + 1);
      checkBoard(
        { ...board, items: board.items.slice(0, search.limit) },
        total,
        titles,
        unread,
      );
      return { postgresMs };
    });
  const { postgresMs } = await timeSql(sql);
  const [row] = await c.db.query(
    'EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, FORMAT JSON) ' + sql,
    args,
  );
  const plan = planShape(row['QUERY PLAN'][0].Plan);
  async function checked() {
    const result = await request();
    assert.equal(result.bytes, initial.bytes);
    assert.equal(result.next, initial.next);
    return result.ms;
  }
  const { apiMs } = await measure(async () => ({ apiMs: await checked() }));
  // Rehearse on the isolated replay only. The application always executes its original query.
  async function drill() {
    const slow = await timeSql('SELECT b.* FROM (' + sql + ') b CROSS JOIN pg_sleep(0.15)');
    const recovered = await timeSql(sql);
    return [postgresMs, slow.postgresMs, recovered.postgresMs];
  }
  return {
    checked,
    drill,
    after: initial.next,
    stats: { postgresMs, apiMs, bodyBytes: initial.bytes, plan },
  };
}

// Closed-loop readers alternate cursor and initial pages with the same session.
// Include all response validation before issuing each reader's next request.
export async function loadPages(readers, pages) {
  async function batch(count) {
    const jobs = Array.from({ length: readers }, async (_, worker) => {
      const times = [];
      for (let i = 0; i < count; i++) {
        const ms = await pages[(worker + i) % pages.length]();
        assert(Number.isFinite(ms) && ms >= 0);
        times.push(ms);
      }
      return times;
    });
    const finished = await Promise.allSettled(jobs);
    const error = finished.find((job) => job.status === 'rejected');
    if (error) throw error.reason;
    return finished.flatMap((job) => job.value);
  }
  await batch(warmup);
  const start = performance.now();
  const times = await batch(samples);
  return {
    readers,
    apiMs: percentiles(times),
    requestsPerSecond: (times.length * 1000) / (performance.now() - start),
  };
}

// Exercise mixed receipts and a routing-only revision independently of the EF-07A comparison.
async function threaded(c, visit, startConsultation) {
  const doctor = await c.staff('doctor');
  const visits = [visit.id];
  for (let i = 1; i < 10; i++) {
    const next = await startConsultation(
      c,
      doctor,
      await c.patient(),
      '2099-01-02T0' + i + ':00:00Z',
    );
    await next.complete();
    visits.push(next.id);
  }
  await c.db.query(
    `WITH numbered AS (SELECT id,row_number() OVER (ORDER BY id) AS n FROM care_items)
    UPDATE care_items i SET visit=($1::uuid[])[1+n%10],revision=4
    FROM numbered WHERE numbered.id=i.id`,
    [visits],
  );
  await c.db.query(`INSERT INTO care_entries(clinic,item,author,revision,action,body)
    SELECT i.clinic,i.id,a."patientId",rev,CASE WHEN rev=1 THEN 'open' ELSE 'reply' END,'Synthetic'
    FROM care_items i JOIN appointments a ON a.clinic=i.clinic AND a.id=i.visit
    CROSS JOIN generate_series(1,3) AS rev`);
  await c.db.query(
    `INSERT INTO care_seen(clinic,item,reader,revision)
    SELECT clinic,id,$1,(ARRAY[1,3,4])[1+row_number() OVER (ORDER BY id)%3] FROM care_items`,
    [doctor.id],
  );
  await c.db.query('ANALYZE');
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
      const load = [];
      for (const readers of [1, 4, 8]) {
        load.push(await loadPages(readers, [one.checked, two.checked]));
      }
      const browser = [];
      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 390, height: 844 },
      ]) {
        browser.push(
          await portal.exercise({ viewport, total, titles, search, after: one.after, measure }),
        );
      }
      report.workloads.push({ total, first: one.stats, next: two.stats, load, browser });
      console.log('Verified both pages at', total, 'items');
      if (total === 10000) {
        if (process.argv.includes('--drill')) report.drill = await one.drill();
        await threaded(c, visit, startConsultation);
        report.threaded = (
          await probePage(c, headers, total, titles.slice(0, 25), undefined, 3333)
        ).stats;
      }
    }
    return report;
  } finally {
    await cleanup?.();
  }
}

if (import.meta.main) {
  const report = await run();
  report.assessment = assess(report);
  await mkdir('.local/bench', { recursive: true });
  const file = '.local/bench/inbox-' + report.started.replaceAll(':', '-') + '.json';
  await writeFile(file, JSON.stringify(report, null, 2) + '\n');
  const summary = render(report);
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
    for (const warning of report.assessment.warnings) console.log('::warning::' + warning);
  }
  console.log('Saved', file);
}
