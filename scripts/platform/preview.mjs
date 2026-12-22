import { setTimeout, clearTimeout } from 'node:timers';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';

export async function preview({ env, name }) {
  const tunnel = spawn(
    'kubectl',
    [
      '--context',
      'kind-' + name,
      'port-forward',
      '--address=127.0.0.1',
      'service/careflow-web',
      ':8080',
    ],
    { env, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const lines = createInterface({ input: tunnel.stdout });
  const cancel = new globalThis.AbortController();
  const stop = () => cancel.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const url = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Preview timed out')), 30000);
      timeout.unref();
      tunnel.once('error', reject);
      tunnel.once('exit', () => {
        clearTimeout(timeout);
        stop();
        reject(new Error('Preview closed'));
      });
      lines.on('line', (line) => {
        const port = line.match(/^Forwarding from 127\.0\.0\.1:(\d+)/)?.[1];
        if (port) {
          clearTimeout(timeout);
          resolve('http://127.0.0.1:' + port);
        }
      });
    });
    for (const path of ['/', '/api/health/ready', '/docs', '/docs-json']) {
      const res = await globalThis.fetch(url + path, {
        signal: globalThis.AbortSignal.timeout(5000),
      });
      assert.equal(res.status, 200, path);
      if (path === '/docs-json') {
        const { paths } = await res.json();
        assert.ok(paths['/appointments']?.post && paths['/me/timeline']?.get);
      } else await res.body.cancel();
    }
    console.log('Preview readiness, Swagger UI and booking contract passed');
    if (!env.CI) {
      console.log('Preview for ten minutes at ' + url + '/. Ctrl+C to finish.');
      await sleep(600000, undefined, { signal: cancel.signal }).catch((error) => {
        if (error.name !== 'AbortError') throw error;
      });
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    lines.close();
    tunnel.kill();
  }
}
