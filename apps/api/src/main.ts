import 'reflect-metadata';
import { createApi, settings } from './index';

async function start() {
  const config = settings();
  const app = await createApi(config);
  app.enableShutdownHooks();
  await app.listen(config.port, '127.0.0.1');
  console.log(`CareFlow (${config.lab}) http://127.0.0.1:${config.port}/docs`);
}

void start();
