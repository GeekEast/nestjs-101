import assert from 'node:assert/strict';

// Advisory ceilings for the fixed synthetic workload. Values are in ms except bytes, CLS and loops.
const limits = {
  sql: 100,
  http: 150,
  body: 12000,
  concurrent: 500,
  turn: 350,
  firstList: 1500,
  LCP: 2500,
  INP: 200,
  CLS: 0.1,
};

function valid(value) {
  assert(Number.isFinite(value) && value >= 0, 'Incomplete inbox measurement');
  return value;
}

export function entryLoops(node) {
  return (
    (node.relation === 'care_entries' ? valid(node.loops) : 0) +
    (node.children ?? []).reduce((sum, child) => sum + entryLoops(child), 0)
  );
}

export function assess(report) {
  const warnings = [];
  const check = (label, metric, value) => {
    if (valid(value) > limits[metric])
      warnings.push(
        label +
          ' ' +
          metric +
          ' exceeded ' +
          limits[metric] +
          ' (' +
          Number(value.toFixed(3)) +
          ')',
      );
  };
  function checkPage(label, page) {
    check(label, 'sql', page.postgresMs.p95);
    check(label, 'http', page.apiMs.p95);
    check(label, 'body', page.bodyBytes);
  }
  assert.deepEqual(
    report.workloads.map((w) => w.total),
    [1000, 10000],
  );
  for (const w of report.workloads) {
    for (const key of ['first', 'next']) {
      const label = w.total + ' ' + key;
      checkPage(label, w[key]);
      if (entryLoops(w[key].plan) >= w.total)
        warnings.push(label + ' revisits entries for every unseen item');
    }
    assert.deepEqual(
      w.load.map((r) => r.readers),
      [1, 4, 8],
    );
    for (const r of w.load) {
      assert.equal(r.apiMs.n, report.samples * r.readers);
      check(w.total + ' x ' + r.readers, 'concurrent', r.apiMs.p95);
    }
    assert.deepEqual(
      w.browser.map((b) => b.viewport.width),
      [1440, 390],
    );
    for (const b of w.browser) {
      const label = w.total + ' at ' + b.viewport.width + 'px';
      assert.equal(b.rows, 25);
      check(label, 'turn', Math.max(b.previousMs.p95, b.nextMs.p95));
      check(label, 'firstList', b.firstListMs);
      for (const metric of ['LCP', 'INP', 'CLS']) check(label, metric, b.vitals[metric]);
    }
  }
  checkPage('Threaded', report.threaded);
  const rehearsal = report.drill?.map((d) => (valid(d.p95) > limits.sql ? 'slow' : 'normal'));
  if (rehearsal && rehearsal.join('/') !== 'normal/slow/normal')
    warnings.push('SQL rehearsal inconclusive. Inspect runner load and the three p95 values.');
  return { limits, warnings, rehearsal };
}

export function render({ workloads, threaded, revision, assessment, drill, samples }) {
  const p = (clock) => clock.p95.toFixed(1);
  const lines = [
    '## Inbox performance',
    '',
    'Revision `' +
      revision +
      '` · ' +
      samples +
      ' samples per reader or direction · p95 milliseconds',
    '',
    '| Items | Page | SQL | HTTP | Body bytes | Entry loops |',
    '|---|---|---:|---:|---:|---:|',
  ];
  const page = (label, key, q) =>
    lines.push(
      '| ' +
        [label, key, p(q.postgresMs), p(q.apiMs), q.bodyBytes, entryLoops(q.plan)].join(' | ') +
        ' |',
    );
  for (const w of workloads) for (const key of ['first', 'next']) page(w.total, key, w[key]);
  page('10000 with replies', 'first', threaded);
  lines.push('', '| Items | Readers | HTTP | Requests/s |', '|---|---:|---:|---:|');
  for (const w of workloads)
    for (const r of w.load)
      lines.push(
        '| ' +
          [w.total, r.readers, p(r.apiMs), r.requestsPerSecond.toFixed(1)].join(' | ') +
          ' |',
      );
  lines.push(
    '',
    'Lab observations from one navigation per viewport. LCP and INP in ms. CLS is unitless.',
    '',
    '| Items | Width | Rows | Next | Previous | First list | LCP | INP | CLS |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  );
  for (const w of workloads)
    for (const b of w.browser)
      lines.push(
        '| ' +
          [
            w.total,
            b.viewport.width,
            b.rows,
            p(b.nextMs),
            p(b.previousMs),
            b.firstListMs.toFixed(1),
            b.vitals.LCP,
            b.vitals.INP,
            b.vitals.CLS.toFixed(3),
          ].join(' | ') +
          ' |',
      );
  if (drill)
    lines.push(
      '',
      'SQL rehearsal p95 · ' +
        drill.map((d, i) => p(d) + ' ' + assessment.rehearsal[i]).join(' → '),
    );
  lines.push(
    '',
    assessment.warnings.length ? '### Investigate' : 'All advisory budgets met.',
    ...assessment.warnings.map((w) => '- ' + w),
    '',
  );
  return lines.join('\n');
}
