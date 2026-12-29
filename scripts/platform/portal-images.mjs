// Probe the images themselves, with no cluster, credentials or API access.
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { portals } from '../ci/components.mjs';

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const assets = new Set();
for (const portal of portals) {
  const id = docker(
    'run',
    '--read-only',
    '--tmpfs',
    '/tmp',
    '-d',
    '-e',
    'WEB_MODE=preview',
    '-p',
    '127.0.0.1::8080',
    'careflow-' + portal + ':preflight',
  );
  try {
    const base = 'http://' + docker('port', id, '8080/tcp');
    const get = (path) =>
      globalThis.fetch(base + path, {
        redirect: 'manual',
        signal: globalThis.AbortSignal.timeout(3000),
      });
    for (let i = 0; i < 40; i++) {
      const res = await get('/healthz').catch(() => null);
      if (res?.status === 204) break;
      if (i === 39) throw Error('Unhealthy ' + portal);
      await delay(200);
    }
    const root = await get('/?clinic=south');
    if (portal === 'patient') assert.equal(root.status, 200);
    else assert.equal(root.headers.get('location'), '/' + portal + '?clinic=south');
    const legacy = await get('/app/clinician?clinic=north');
    assert.equal(legacy.status, 308);
    assert.equal(legacy.headers.get('location'), '/clinician?clinic=north');
    for (const role of portals) {
      const response = await get('/' + role + '/?clinic=north');
      if (role !== portal) {
        assert.equal(response.status, 404);
        continue;
      }
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const links = [...(await response.text()).matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)];
      assert.ok(links.length >= 2);
      for (const [, link] of links) {
        assert.ok(link.startsWith('/assets/' + portal + '-') && !assets.has(link));
        assets.add(link);
        const file = await get(link);
        assert.equal(file.status, 200);
        assert.match(file.headers.get('cache-control'), /immutable/);
        await file.arrayBuffer();
      }
    }
    console.log(portal + ' image routes and assets passed.');
  } finally {
    docker('rm', '-f', id);
  }
}
