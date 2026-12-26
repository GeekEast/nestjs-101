// Preview rehearsal marker for an API-only image input.
import 'reflect-metadata';
import { createApi, settings } from './index';
import { DataSource } from 'typeorm';
import { startSignals, observePool } from './cloud/telemetry';
import { DrainState } from './cloud/http';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Server } from 'node:http';

async function start() {
  const config = settings();
  const cloud = config.lab === 'cloud';
  const stopSignals = cloud ? startSignals('api') : undefined;
  const app = await createApi(
    config,
    cloud ? { logger: false, abortOnError: false } : undefined,
  );
  if (cloud) {
    observePool(app.get(DataSource), 'api');
    const health = app.get(DrainState);
    process.once('SIGTERM', async () => {
      health.draining = true;
      await sleep(5000);
      // Stop accepting requests before Nest disposes the database pool.
      await new Promise<void>((resolve) =>
        (app.getHttpServer() as Server).close(() => resolve()),
      );
      await stopSignals?.();
      await app.close();
    });
    await app.listen(config.port, '0.0.0.0');
    console.log('CareFlow cloud API listening');
    return;
  }
  app.enableShutdownHooks();
  await app.listen(config.port, '127.0.0.1');
  console.log(`CareFlow (${config.lab}) http://127.0.0.1:${config.port}/docs`);
}

void start().catch(() => {
  console.error('API startup failed. Check settings, connectivity and pending migrations.');
  process.exit(1);
});
