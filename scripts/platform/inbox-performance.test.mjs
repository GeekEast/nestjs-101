import assert from 'node:assert/strict';
import test from 'node:test';
import { checkBoard, measure, planShape } from '../inbox-performance.mjs';

test('four warm-ups stay out of both nearest-rank distributions', async () => {
  let i = -4;
  const timings = await measure(async () => {
    const n = ++i;
    return { next: n > 0 ? n : 9999, previous: n > 0 ? 41 - n : 9999 };
  });
  assert.equal(i, 40);
  assert.deepEqual(timings.next, { n: 40, p50: 20, p95: 38 });
  assert.deepEqual(timings.previous, timings.next);
});

test('missing or invalid timings cannot produce a faster baseline', async () => {
  let i = 0;
  await assert.rejects(measure(async () => (++i === 9 ? {} : { sql: 42 })));
  for (const ms of [-1, NaN, Infinity, null]) {
    await assert.rejects(
      measure(async () => ({ api: ms })),
      /Invalid duration/,
    );
  }
});

test('a stale page, truncated response or wrong exact counts invalidate the sample', () => {
  const titles = Array.from({ length: 25 }, (_, index) => 'Synthetic ' + index);
  const items = titles.map((title) => ({ title }));
  const board = { total: 1000, unread: 1000, overdue: 0, items };
  checkBoard(board, 1000, titles);
  for (const patch of [
    { items: items.slice(0, 24) },
    { items: items.toReversed() },
    { items: items.map(() => items[0]) },
    { total: 25 },
    { unread: 0 },
    { overdue: 1 },
  ]) {
    assert.throws(() => checkBoard({ ...board, ...patch }, 1000, titles));
  }
});

test('plan export retains nested work counters and drops raw expressions at every depth', () => {
  const plan = planShape({
    'Node Type': 'Limit',
    'Actual Rows': 26,
    'Shared Hit Blocks': 42,
    Filter: 'private predicate',
    Plans: [
      {
        'Node Type': 'Seq Scan',
        'Relation Name': 'care_items',
        'Actual Rows': 1000,
        'Actual Loops': 2,
        'Index Cond': 'private condition',
        Output: ['private output'],
      },
    ],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(plan)), {
    type: 'Limit',
    rows: 26,
    hits: 42,
    children: [{ type: 'Seq Scan', relation: 'care_items', rows: 1000, loops: 2 }],
  });
});
