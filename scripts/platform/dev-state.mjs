import { readFileSync, globSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { catalog } from '../context/catalog.mjs';
import { run, sandboxContext, selectedContext } from './developer.mjs';
import { portals } from '../ci/components.mjs';
import { targets } from './dev-promotion.mjs';
import { apiConfirmation } from './dev-compatibility.mjs';

import { summarize } from './release-runtime.mjs';
export { summarize };

const read = (file) => readFileSync(file, 'utf8');
const hash = /^[a-f0-9]{40}$/;
const digest = /sha256:[a-f0-9]{64}$/;
const sha = (value) => (typeof value === 'string' ? (value.match(digest)?.[0] ?? null) : null);
export function architecture() {
  const files = globSync([
    'apps/*/package.json',
    'packages/*/package.json',
    'infra/catalog/*.yaml',
  ]).map((p) => p.replaceAll('\\', '/'));
  const { entities, edges, releases } = catalog({ files, read });
  return {
    entities: [...entities.values()].map(({ ref, spec, file }) => ({
      ref,
      owner: spec.owner,
      system: spec.system,
      file,
    })),
    edges,
    releases,
  };
}

// Read the API and each portal at one main revision, even across concurrent promotions.
export async function pins(call, keys = ['api', ...portals]) {
  const get = async (path) =>
    JSON.parse(
      await call('gh', [
        'api',
        '--hostname',
        'github.com',
        'repos/GeekEast/nestjs-101/' + path,
      ]),
    );
  const { sha: main } = await get('commits/main');
  if (!hash.test(main)) throw Error();
  const release = {};
  for (const key of keys) {
    const { file } = targets[key];
    const response = await get('contents/' + file + '?ref=' + main);
    const pin = JSON.parse(Buffer.from(response.content, 'base64').toString('utf8'));
    if (!hash.test(pin.revision) || !pin.digest || sha(pin.digest) !== pin.digest)
      throw Error();
    release[key] = { revision: pin.revision, digest: pin.digest };
  }
  return { main, release };
}

// Render known fields only. Never forward free text, URLs, headers or identifiers.
export function safeLogs(text, role, paths) {
  const operations = new Set([
    ...paths.map((p) => p.replace(/\{(\w+)\}/g, ':$1')),
    'unmatched',
    '/health/ready',
    '/health/live',
  ]);
  const rows = [];
  for (const line of text.split('\n')) {
    const [timestamp, ...message] = line.split(' ');
    if (!/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(timestamp)) continue;
    try {
      const row = JSON.parse(message.join(' '));
      if (row.component !== role) continue;
      if (
        role === 'api' &&
        Number.isInteger(row.status) &&
        row.status >= 100 &&
        row.status <= 599
      ) {
        rows.push({
          timestamp,
          role,
          operation: operations.has(row.operation) ? row.operation : 'other',
          status: row.status,
          ms: Number.isFinite(row.seconds) ? Math.round(1000 * row.seconds) : undefined,
        });
      } else if (role !== 'api' && ['retry', 'unrecognized'].includes(row.outcome))
        rows.push({ timestamp, role, outcome: row.outcome });
    } catch {
      continue;
    }
  }
  return rows;
}

export async function report(command, role, call = run, context) {
  const data = architecture();
  const { releases } = data;
  if (command === 'catalog') return data;
  const ctx = await sandboxContext(call, context);
  const kube = (namespace, ...args) =>
    call('kubectl', ['--context', ctx, '--request-timeout=10s', '-n', namespace, ...args]);
  if (command === 'logs') {
    if (!['api', 'relay', 'worker'].includes(role)) throw Error();
    const lines = await kube(
      'careflow',
      'logs',
      '-l',
      'app=careflow-' + role,
      '--tail=50',
      '--timestamps=true',
      '--since=15m',
    );
    return {
      role,
      events: safeLogs(
        lines,
        role,
        Object.keys(JSON.parse(read('apps/api/openapi.json')).paths),
      ),
    };
  }
  const list = async (ns, kind) => JSON.parse(await kube(ns, 'get', kind, '-o', 'json')).items;
  const [objects, apps, expected] = await Promise.all([
    list('careflow', 'deployments,jobs,pods,services,rollouts.argoproj.io'),
    list('argocd', 'applications.argoproj.io'),
    command === 'release' ? pins(call, Object.keys(releases)) : undefined,
  ]);
  return summarize(releases, objects, apps, expected);
}

function display(data) {
  if (data.entities) {
    console.table(data.entities);
    for (const [from, label, to] of data.edges) console.log(from, label, to);
  } else if (data.events) {
    if (data.events.length) console.table(data.events);
    else console.log('No supported structured events in the last 15 minutes.');
  } else {
    if (data.main) console.log('GitHub main', data.main);
    for (const c of data.components) {
      console.log(c.application, c.sync, c.health, c.phase, c.revision ?? 'unknown');
      if (c.target)
        console.log(
          'Desired',
          c.target.revision,
          c.target.digest,
          'parity',
          c.parity ? 'matched' : 'MISMATCH',
        );
      console.table(
        c.workloads.map((w) => ({
          role: w.role,
          ready: w.ready + '/' + w.desired,
          restarts: w.restarts,
          digest: w.image?.slice(7, 19) ?? 'missing',
          status: w.ok ? 'OK' : 'CHECK',
        })),
      );
    }
  }
}

async function main() {
  const {
    values,
    positionals: [command, role, ...extra],
  } = parseArgs({
    allowPositionals: true,
    options: { json: { type: 'boolean' }, 'api-ready': { type: 'boolean' } },
  });
  if (
    extra.length ||
    (values['api-ready'] && (command !== 'release' || values.json)) ||
    !['status', 'release', 'logs', 'catalog'].includes(command) ||
    (command === 'logs' ? !['api', 'worker', 'relay'].includes(role) : role !== undefined)
  )
    throw Error();
  try {
    const result = await report(
      command,
      role,
      run,
      command === 'catalog' ? undefined : selectedContext(),
    );
    if (values['api-ready']) {
      const confirmation = apiConfirmation(result);
      if (!confirmation) {
        console.error('No confirmation. The API has not converged on its Git pin.');
        process.exitCode = 1;
      } else console.log(confirmation);
      return;
    }
    if (values.json) console.log(JSON.stringify(result));
    else display(result);
    if (result.ok === false) process.exitCode = 1;
  } catch {
    const error =
      command === 'catalog'
        ? 'Check the software catalog.'
        : 'Check sandbox sign-in, context and read permissions.' +
          (command === 'release' ? ' Check gh auth status for github.com.' : '');
    if (values.json) console.log(JSON.stringify({ ok: false, error }));
    else console.error(error);
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error(
      'Usage: dev:catalog | dev:status | dev:release [--api-ready] | dev:logs <api|worker|relay> [--json]',
    );
    process.exitCode = 2;
  });
