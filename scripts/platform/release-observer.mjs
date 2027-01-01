import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { get } from 'node:https';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { targets } from './dev-pins.mjs';
import { requirementsFile } from './dev-compatibility.mjs';
import { reportReadiness, slot } from './release-feedback.mjs';

const project = '/apis/kargo.akuity.io/v1alpha1/namespaces/careflow-dev-release/';
const definition = {
  application: 'careflow',
  deployments: ['api', 'worker', 'relay'],
  migration: 'migrate',
};
const tokenDir = '/var/run/secrets/kubernetes.io/serviceaccount/';
const repo = 'GeekEast/nestjs-101';

function cluster(path) {
  return new Promise((resolve, reject) => {
    const options = {
      ca: readFileSync(tokenDir + 'ca.crt'),
      headers: { Authorization: 'Bearer ' + readFileSync(tokenDir + 'token', 'utf8').trim() },
      signal: globalThis.AbortSignal.timeout(8000),
    };
    get('https://kubernetes.default.svc' + path, options, (response) => {
      response.setEncoding('utf8');
      let body = '';
      response.on('error', reject);
      response.on('data', (chunk) => {
        body += chunk;
      });
      response.on('end', () => {
        try {
          if (response.statusCode !== 200)
            throw Object.assign(Error('Cluster read failed'), { status: response.statusCode });
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    }).on('error', reject);
  });
}

async function immutable(sha, file) {
  assert.match(sha, /^[a-f0-9]{40}$/);
  const response = await globalThis.fetch(
    'https://raw.githubusercontent.com/' + repo + '/' + sha + '/' + file,
    {
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(10000),
    },
  );
  assert.ok(response.ok);
  return response.json();
}

export function latest(freights, portal, now) {
  const newest = freights
    .filter((f) => f.origin?.kind === 'Warehouse' && f.origin.name === portal)
    .sort(
      (a, b) =>
        Date.parse(b.metadata.creationTimestamp) - Date.parse(a.metadata.creationTimestamp),
    )[0];
  if (!newest) return;
  const age = now - Date.parse(newest.metadata.creationTimestamp);
  if (!(age >= 0 && age < 15 * 60 * 1000)) return;
  assert.equal(newest.commits.length, 1);
  const [commit] = newest.commits;
  assert.equal(commit.repoURL, 'https://github.com/' + repo + '.git');
  assert.equal(commit.branch, 'dev-candidates/' + portal);
  assert.match(commit.id, /^[a-f0-9]{40}$/);
  return { source: commit.id, freight: newest.metadata.name };
}

async function pinned(portal, source) {
  const { portal: name, base, candidate } = await immutable(source, 'candidate.json');
  assert.equal(portal, name);
  const [pin, active, contract, document] = await Promise.all([
    immutable(base, targets.api.file),
    immutable(base, targets[portal].file),
    immutable(candidate.revision, requirementsFile),
    immutable(candidate.api.revision, 'apps/api/openapi.json'),
  ]);
  return {
    request: { dev: true, portal, base, candidate, source },
    pin,
    active,
    required: contract[portal],
    document,
  };
}

export async function live(portal, freight, read = cluster) {
  const application = await read(
    '/apis/argoproj.io/v1alpha1/namespaces/argocd/applications/careflow',
  );
  const mode = application.spec.source.helm.valuesObject.devAuthorization ?? 'disabled';
  const [promotions, pods, projection, ...objects] = await Promise.all([
    read(project + 'promotions'),
    read('/api/v1/namespaces/careflow/pods'),
    read('/apis/apps/v1/namespaces/careflow/deployments/careflow-projection').catch((error) => {
      if (error.status !== 404 || mode !== 'disabled') throw error;
    }),
    read('/apis/batch/v1/namespaces/careflow/jobs/careflow-migrate'),
    ...definition.deployments.map((role) =>
      read('/apis/apps/v1/namespaces/careflow/deployments/careflow-' + role),
    ),
  ]);
  if (projection) objects.push(projection);
  const promotion = promotions.items.find(
    (p) =>
      p.spec.freight === freight && p.spec.stage === portal && p.status?.phase === 'Succeeded',
  );
  for (const pod of pods.items) objects.push({ ...pod, kind: 'Pod' });
  return { promotion, applications: [application], objects, definition, freight };
}

// Finish gathering the async inputs before running the shared admission rules.
// Persist a negative result even if a Kubernetes read or a contract check failed.
export async function observe({ getSlot, putSlot, inspect }, data, clock = Date.now) {
  const { request } = data;
  const Name = slot(request.portal, true);
  const started = clock();
  let write, previous, snapshot, failure;
  try {
    previous = await getSlot({ Name });
    snapshot = await inspect();
  } catch (error) {
    failure = error;
  }
  try {
    reportReadiness(
      {
        get: () => previous,
        put: (input) => {
          write = input;
        },
      },
      request,
      () => {
        if (failure) throw failure;
        if (!snapshot) return {};
        return { ...data, ...snapshot, pending: request.candidate };
      },
      () => started,
    );
  } finally {
    if (write) await putSlot(write);
  }
  if (write) console.log(request.portal, JSON.parse(write.Value).ready ? 'ready' : 'waiting');
}

// Discovery errors also revoke cached requests. No pod data is needed for a denial.
export async function reconcile(portal, discovery, cache, ports) {
  let head;
  try {
    const { items } = await discovery;
    head = latest(items, portal, Date.now());
    if (head && cache.get(portal)?.request.source !== head.source)
      cache.set(portal, await pinned(portal, head.source));
  } finally {
    const data = cache.get(portal);
    if (data) {
      const matched = head && head.source === data.request.source;
      await observe(
        { ...ports, inspect: () => (matched ? live(portal, head.freight) : null) },
        data,
      );
      if (!matched) cache.delete(portal);
    }
  }
}

async function run() {
  const { GetParameterCommand, PutParameterCommand, SSMClient } =
    await import('@aws-sdk/client-ssm');
  const client = new SSMClient({ region: 'ap-southeast-2', maxAttempts: 2 });
  const selected = process.env.RELEASE_PORTALS.split(',');
  selected.forEach((portal) => slot(portal, true));
  const cache = new Map();
  const ports = {
    getSlot: (input) =>
      client.send(new GetParameterCommand(input), {
        abortSignal: globalThis.AbortSignal.timeout(8000),
      }),
    putSlot: (input) =>
      client.send(new PutParameterCommand(input), {
        abortSignal: globalThis.AbortSignal.timeout(8000),
      }),
  };
  while (true) {
    const discovery = cluster(project + 'freights');
    await Promise.all(
      selected.map(async (portal) => {
        try {
          await reconcile(portal, discovery, cache, ports);
        } catch (error) {
          console.error(
            portal,
            'inspection failed',
            error.name,
            error.code ?? error.status ?? '',
          );
        }
      }),
    );
    await delay(15000);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
