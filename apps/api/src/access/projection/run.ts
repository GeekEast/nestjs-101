import 'reflect-metadata';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { DataSource } from 'typeorm';
import { assertDevDatabase } from './schema';
import { SpiceDB } from './graph';
import { AuthorizationProjection } from './sync';
import { startAuthorizationWorker } from './worker';

// Only the projector gets the writer identity and column-scoped SQL login.
async function run() {
  const url = process.env.DATABASE_URL ?? '';
  if (
    process.env.CAREFLOW_PROJECT_PERMISSIONS !== 'dev' ||
    process.env.PREVIEW_HOST ||
    process.env.PREVIEW_ROLE
  )
    throw Error('Private deployment required');
  assertDevDatabase(url, 'projection');
  const db = await new DataSource({
    type: 'postgres',
    url,
    poolSize: 2,
    connectTimeoutMS: 5000,
    extra: { statement_timeout: 10000 },
  }).initialize();
  const projection = new AuthorizationProjection(db, SpiceDB.dev(), 'dev');
  const stop = new AbortController();
  process.once('SIGTERM', () => stop.abort());
  process.once('SIGINT', () => stop.abort());
  const ready = createServer((req, res) => {
    const fresh = Date.now() - projection.lastSuccess < 45000;
    res.writeHead(req.url !== '/ready' ? 404 : fresh ? 200 : 503).end();
  });
  ready.listen(3110, '0.0.0.0');
  try {
    while (!stop.signal.aborted) {
      const worker = await startAuthorizationWorker('careflow-temporal:7443', projection);
      try {
        const renew = new AbortController();
        try {
          const ended = await Promise.race([
            worker.running.then(() => true),
            sleep(12 * 60 * 60 * 1000, false, {
              signal: AbortSignal.any([stop.signal, renew.signal]),
            }),
          ]);
          if (ended && !stop.signal.aborted) throw Error('Permission worker terminated');
        } catch (error) {
          if (!stop.signal.aborted) throw error;
        } finally {
          renew.abort();
        }
      } finally {
        await worker.stop();
      }
    }
  } finally {
    ready.close();
    await db.destroy();
  }
}
void run().catch(() => {
  console.error('Authorization projector stopped. Check database, certificates and Temporal.');
  process.exitCode = 1;
});
