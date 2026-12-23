// Executed in a kind API pod. Check the actual Nginx response, including error paths.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const cdn = process.argv[2] === 'cdn';
const get = async (path, status = 200) => {
  const r = await globalThis.fetch('http://careflow-web:8080' + path, { redirect: 'manual' });
  assert.equal(r.status, status, path);
  return r;
};
// A ready Deployment can precede the Service route on the caller's node.
// Retry only connection failures. HTTP and cache assertions must fail immediately.
const deadline = Date.now() + 30000;
for (;;) {
  try {
    await get('/healthz', 204);
    break;
  } catch (error) {
    if (Date.now() >= deadline || !['ECONNREFUSED', 'ECONNRESET'].includes(error.cause?.code))
      throw error;
    await delay(500);
  }
}
const html = await get('/');
assert.equal(html.headers.get('cache-control'), 'no-store');
const body = await html.text();
assert.ok(body.includes('CareFlow'));
for (const page of ['/patient', '/clinician', '/patient/', '/clinician/']) {
  assert.equal(await (await get(page)).text(), body);
}
for (const [old, canonical] of [
  ['/app', '/'],
  ['/app/', '/'],
  ['/app/directory', '/'],
  ['/app/patient?clinic=south&view=appointments', '/patient?clinic=south&view=appointments'],
  ['/app/clinician/?clinic=north&week=2028-01-03', '/clinician?clinic=north&week=2028-01-03'],
  ['/app/portraits/practitioners.webp', '/portraits/practitioners.webp'],
]) {
  const redirect = await get(old, 308);
  assert.equal(redirect.headers.get('location'), canonical);
  assert.equal(redirect.headers.get('cache-control'), 'no-store');
}
for (const api of ['/clinician/availability', '/api/clinician/availability']) {
  assert.match((await get(api, 401)).headers.get('content-type'), /json/);
}
const portraits = await get('/portraits/practitioners.webp');
assert.equal(portraits.headers.get('content-type'), 'image/webp');
assert.equal(portraits.headers.get('cache-control'), 'no-cache');
await get('/portraits/missing.webp', 404);
const assets = [...body.matchAll(/(?:href|src)="([^"]+\/assets\/[^"]+|\/assets\/[^"]+)"/g)];
assert.equal(assets.length, 2);
for (const [, link] of assets) {
  assert.equal(link.startsWith('https://dexample.cloudfront.net/'), cdn);
  const { pathname } = new globalThis.URL(link, 'https://example.org');
  assert.match(pathname, /^\/assets\/[\w-]+-[\w-]{8,}\.(js|css)$/);
  const file = await get(pathname);
  assert.match(file.headers.get('cache-control'), /immutable/);
  assert.doesNotMatch(file.headers.get('content-type'), /html/);
}
const failure = await get('/assets/missing.js', 404);
assert.doesNotMatch(failure.headers.get('cache-control') ?? '', /immutable/);
for (const p of ['/api/docs-json', '/docs-json']) {
  const result = await get(p);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.ok((await result.json()).paths['/appointments'].post);
}
assert.equal((await get('/api/slots', 401)).headers.get('cache-control'), 'no-store');
assert.ok((await (await get('/docs')).text()).includes('Swagger UI'));
console.log('Web routing and cache checks passed', cdn ? 'with CDN URLs' : 'with local URLs');
