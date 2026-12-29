import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { TestContext } from 'node:test';
import { SpiceDB, ref, member, tuple } from '@careflow/api';
export { ref, member, tuple };

const root = resolve(__dirname, '../../infra/authorization');

export async function startLab(t: TestContext, withTemporal = false) {
  const project = 'careflow-auth-' + randomUUID();
  const env = {
    ...process.env,
    LAB_PG_PASSWORD: randomBytes(32).toString('hex'),
    LAB_SPICEDB_KEY: randomBytes(32).toString('hex'),
  };
  function compose(...args: string[]) {
    return execFileSync(
      'docker',
      [
        'compose',
        '-p',
        project,
        '-f',
        resolve(root, 'compose.yaml'),
        ...(withTemporal ? ['--profile', 'notifications'] : []),
        ...args,
      ],
      {
        env,
        encoding: 'utf8',
        timeout: 180_000,
        windowsHide: true,
      },
    ).trim();
  }
  t.after(() => {
    compose('down', '--volumes', '--timeout', '3');
  });
  async function connect() {
    const endpoint = compose('port', 'spicedb', '8443');
    if (!/^127\.0\.0\.1:\d+$/.test(endpoint))
      throw new Error('Expected a loopback-only SpiceDB port');
    const graph = new SpiceDB('http://' + endpoint, env.LAB_SPICEDB_KEY);
    await graph.ready();
    return graph;
  }
  compose('up', '-d', 'spicedb');
  const graph = await connect();
  await graph.install(readFileSync(resolve(root, 'schema.zed'), 'utf8'));
  if (withTemporal) compose('up', '-d', '--wait', 'temporal');
  return {
    graph,
    temporal: () => compose('port', 'temporal', '7233'),
    stop() {
      compose('stop', '--timeout', '3', 'spicedb');
    },
    async restart() {
      compose('start', 'spicedb');
      return connect();
    },
  };
}
