// Run inside the same network namespace as the disposable DevLake container.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { sync } from './devlake-sync.mjs';

const input = JSON.parse(readFileSync(0, 'utf8'));
const read = {
  api: async () =>
    input.pulls.map((p) => ({
      number: p.pullRequestKey,
      merge_commit_sha: p.mergeCommitSha,
      head: { sha: p.headCommitSha },
      base: { ref: 'main', repo: { full_name: 'GeekEast/nestjs-101' } },
      created_at: p.createdDate,
      merged_at: p.mergedDate,
    })),
};
const client = new Client({
  host: 'postgres',
  database: 'lake',
  user: 'careflow_trace',
  password: process.env.TRACE_PASSWORD,
});
await client.connect();
try {
  const state = { version: 1, rows: input.rows };
  if (input.initial) {
    const pending = state.rows.map((t) => ({
      ...t,
      state: 'Unobserved',
      evidence: undefined,
      lead: null,
      healthyAt: undefined,
    }));
    assert.deepEqual(await sync(client, { ...state, rows: pending }, read), {
      stored: pending.length,
      failed: 0,
    });
    assert.deepEqual(await sync(client, state, read), {
      stored: state.rows.filter((t) => t.healthyAt).length,
      failed: 0,
    });
  }
  assert.deepEqual(await sync(client, state, read), { stored: 0, failed: 0 });
  await assert.rejects(client.query('SELECT * FROM public.pull_requests'), { code: '42501' });
} finally {
  await client.end();
}
