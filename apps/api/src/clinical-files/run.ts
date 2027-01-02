import 'reflect-metadata';
import { createServer } from 'node:http';
import { DataSource } from 'typeorm';
import { assertDevDatabase } from '../access/projection/schema';
import { serveFiles } from '../notifications/worker';
import { scannerReady } from './scanner';

async function run() {
  const url = process.env.DATABASE_URL ?? '';
  if (process.env.PREVIEW_HOST || process.env.PREVIEW_ROLE) throw Error('Private Dev required');
  assertDevDatabase(url, 'files');
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  const db = await new DataSource({
    type: 'postgres',
    url,
    poolSize: 2,
    connectTimeoutMS: 5000,
    extra: { statement_timeout: 10000 },
  }).initialize();
  let lastSweep = 0;
  const probe = createServer(async (req, res) => {
    if (req.url !== '/ready') return res.writeHead(404).end();
    const ready = Date.now() - lastSweep < 45000 && (await scannerReady().catch(() => false));
    res.writeHead(ready ? 200 : 503).end();
  });
  probe.listen(3110, '0.0.0.0');
  try {
    await serveFiles(db, stop.signal, 'careflow-dev', {
      heartbeat() {
        lastSweep = Date.now();
      },
    });
  } finally {
    probe.close();
    await db.destroy();
  }
}
void run().catch(() => {
  console.error('File worker startup failed. Check database and workflow access.');
  process.exitCode = 1;
});
