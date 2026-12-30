import {
  Authorization,
  AuthorizationProjection,
  settings,
  startAuthorizationWorker,
} from '@careflow/api';
import { startLab } from './spicedb';
import { api, isolatedDatabase } from './support';

// Use a new graph, SQL database and Temporal queue for every invocation.
// Do not inherit a hosted identity, non-local database URL or provider configuration.
async function run() {
  const cleanups: (() => void | Promise<void>)[] = [];
  const lifecycle = { after: (fn: () => void | Promise<void>) => cleanups.push(fn) };
  const stop = new AbortController();
  const shutdown = () => stop.abort();
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  try {
    const lab = await startLab(lifecycle, true);
    const {
      db,
      config,
      cleanups: beforeDrop,
    } = await isolatedDatabase(lifecycle, 'care', 'authorization-lab');
    const { PORT, DOCTOR_PASSWORD, SECOND_PASSWORD, DESK_PASSWORD, ADMIN_PASSWORD } =
      process.env;
    const local = settings(
      'care',
      {
        DATABASE_URL: config.database,
        JWT_SECRET: config.jwtSecret,
        PORT,
        DOCTOR_PASSWORD,
        SECOND_PASSWORD,
        DESK_PASSWORD,
        ADMIN_PASSWORD,
      },
      ['--sample-schedule'],
    );
    const app = await api(local, lab.graph);
    beforeDrop.push(() => app.close());
    if (!app.get(Authorization).enforcing) throw Error('Graph enforcement required');
    const projection = new AuthorizationProjection(db, lab.graph);
    await projection.sync();
    const worker = await startAuthorizationWorker(lab.temporal(), projection);
    beforeDrop.push(() => worker.stop());
    if (stop.signal.aborted) return;
    const smoke = process.argv.includes('--smoke');
    await app.listen(smoke ? 0 : local.port, '127.0.0.1');
    console.log(
      'SpiceDB enforcement active for Support and shared records at ' + (await app.getUrl()),
    );
    if (smoke) {
      const origin = await app.getUrl();
      const headers = { 'x-careflow-portal': 'support', 'content-type': 'application/json' };
      const session = await fetch(origin + '/auth/session', {
        method: 'POST',
        headers,
        redirect: 'error',
        body: JSON.stringify({ handle: 'desk', password: local.passwords.desk }),
      });
      const cookie = session.headers.get('set-cookie')?.split(';')[0];
      if (session.status !== 201 || !cookie) throw Error('Support session required');
      const activity = () =>
        fetch(origin + '/support/activity', {
          headers: { ...headers, cookie },
          redirect: 'error',
        });
      if ((await activity()).status !== 200) throw Error('Expected a projected grant');
      lab.stop();
      if ((await activity()).status !== 503) throw Error('Expected denial during outage');
      console.log('Support access verified before and during a SpiceDB outage');
      return;
    }
    if (!stop.signal.aborted)
      await new Promise<void>((resolve) =>
        stop.signal.addEventListener('abort', () => resolve(), { once: true }),
      );
  } finally {
    for (const cleanup of cleanups.reverse()) {
      try {
        await cleanup();
      } catch {
        console.error('Local authorization cleanup failed');
        process.exitCode = 1;
      }
    }
  }
}

void run().catch(() => {
  console.error(
    'Authorization lab failed. Check Docker, local PostgreSQL, staff settings and PORT.',
  );
  process.exitCode = 1;
});
