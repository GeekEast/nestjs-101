import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';
import { chromium } from 'playwright-core';
import { URL } from 'node:url';

const base = 'http://127.0.0.1:7007';
const local = 'tools/backstage/.local/data/';
const expected = parseAllDocuments(readFileSync(local + 'catalog.yaml', 'utf8')).map((d) =>
  d.toJS(),
);
const snapshot = JSON.parse(readFileSync(local + 'workloads.json', 'utf8'));
async function wait(label, callback) {
  const until = Date.now() + 210000;
  do {
    try {
      if (await callback()) return;
    } catch (error) {
      if (!error.cause?.code?.startsWith('ECONN')) throw error;
    }
    await delay(2500);
  } while (Date.now() < until);
  throw new Error('Timed out waiting for ' + label);
}
const api = (path, options = {}) =>
  globalThis.fetch(base + '/api/' + path, {
    signal: globalThis.AbortSignal.timeout(15000),
    ...options,
  });
let headers;
await wait('local guest provider', async () => {
  const response = await api('auth/guest/refresh', {
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
  });
  if (!response.ok) return false;
  const { backstageIdentity } = await response.json();
  if (!backstageIdentity?.token) return false;
  headers = {
    Authorization: 'Bearer ' + backstageIdentity.token,
    'Content-Type': 'application/json',
  };
  return true;
});
assert.equal((await api('catalog/entities')).status, 401);
const get = async (path) => {
  const response = await api(path, { headers });
  assert.ok(response.ok, path + ' returned ' + response.status);
  return response.json();
};
let entities;
await wait('catalog ingestion', async () => {
  entities = await get('catalog/entities');
  return expected.every((e) =>
    entities.some(
      (i) =>
        i.kind === e.kind &&
        i.metadata.name === e.metadata.name &&
        i.metadata.annotations['careflow.dev/captured-at'] ===
          e.metadata.annotations['careflow.dev/captured-at'] &&
        JSON.stringify(i.metadata.links) === JSON.stringify(e.metadata.links) &&
        (i.kind !== 'API' || i.spec.definition === e.spec.definition),
    ),
  );
});
const select = (name) => entities.find((e) => e.metadata.name === name);
const spec = JSON.parse(select('careflow-rest').spec.definition);
assert.ok(spec.components.securitySchemes.bearer && spec.paths['/invoices/{id}/pay']);
assert.ok(
  select('careflow-api').relations.some(
    (r) => r.type === 'providesApi' && r.targetRef === 'api:default/careflow-rest',
  ),
);
assert.ok(
  (await api('techdocs/static/docs/default/system/careflow/index.html', { headers })).ok,
);
console.log('Catalog, ownership, contract and TechDocs passed.');
for (const name of ['careflow-api', 'careflow-web']) {
  const response = await api('kubernetes/services/' + name, {
    method: 'POST',
    headers,
    body: JSON.stringify({ entity: select(name) }),
  });
  assert.ok(response.ok, 'Kubernetes plugin HTTP ' + response.status);
  const { items } = await response.json();
  assert.equal(items.length, 1);
  const cluster = items[0];
  const fresh = snapshot.resources && Date.now() - snapshot.timestamp < 900000;
  const deployments = cluster.resources.find((r) => r.type === 'deployments')?.resources ?? [];
  if (fresh) {
    assert.equal(cluster.errors.length, 0, 'Kubernetes adapter failed');
    const wanted = snapshot.resources.deployments.filter(
      (d) => (d.metadata.name === 'careflow-web') === (name === 'careflow-web'),
    );
    assert.deepEqual(
      deployments.map((d) => d.metadata.name).sort(),
      wanted.map((d) => d.metadata.name).sort(),
    );
  } else {
    assert.equal(deployments.length, 0);
    assert.ok(cluster.errors.length, 'Expired or unavailable data must be explicit');
  }
}
console.log('Kubernetes snapshot checks passed.');
await wait('catalog and document search indexes', async () => {
  for (const [type, term] of [
    ['software-catalog', 'careflow'],
    ['techdocs', 'outbox'],
  ]) {
    if (
      !(await get('search/query?term=' + term + '&types%5B%5D=' + type)).results.some(
        (r) => r.type === type,
      )
    )
      return false;
  }
  return true;
});
console.log('PostgreSQL search passed.');
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ baseURL: base });
  // CI and local regression tests never need remote data or a personal browser profile.
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
  );
  await page.goto('/');
  await page.getByRole('button', { name: /enter/i }).click();
  await page.getByText('Browse catalog', { exact: false }).click();
  await page.getByText('careflow-api', { exact: true }).first().waitFor();
  await page.goto('/catalog-graph');
  await page
    .getByText(/careflow-web/)
    .first()
    .waitFor();
  await page.goto('/catalog/default/api/careflow-rest/definition');
  await page.getByText('/appointments', { exact: true }).first().waitFor();
  await page.goto('/docs/default/system/careflow');
  await page.getByText('CareFlow Engineering', { exact: true }).first().waitFor();
  console.log('Chromium portal navigation passed.');
} finally {
  await browser.close();
}
