import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  createApi,
  databaseOptions,
  Lab,
  settings,
  Settings,
  type SpiceDB,
} from '@careflow/api';

export function fixture(lab: Lab = 'postgres') {
  const namespace = 'lab_' + randomUUID().replaceAll('-', '');
  return {
    ...settings(lab, {
      DATABASE_URL: 'postgres://careflow:local@127.0.0.1:15432/' + namespace,
      JWT_SECRET: randomUUID(),
      DOCTOR_PASSWORD: randomUUID(),
      DESK_PASSWORD: randomUUID(),
      SECOND_PASSWORD: randomUUID(),
      ADMIN_PASSWORD: randomUUID(),
    }),
    namespace,
  };
}

export async function api(config: Settings, graph?: SpiceDB): Promise<INestApplication> {
  const app = await createApi(config, { logger: false, abortOnError: false }, graph);
  await app.init();
  return app;
}

export async function isolatedDatabase(
  t: { after(cleanup: () => Promise<void>): void },
  lab: Lab,
  profile?: 'authorization-lab',
) {
  const config = fixture(lab);
  const admin = await new DataSource({
    type: 'postgres',
    url: new URL('/postgres', config.database).href,
  }).initialize();
  try {
    await admin.query('CREATE DATABASE ' + config.namespace);
  } finally {
    await admin.destroy();
  }
  const db = await new DataSource(databaseOptions(config.database, profile)).initialize();
  const cleanups: (() => Promise<unknown>)[] = [];
  t.after(async () => {
    try {
      for (const cleanup of cleanups.reverse()) await cleanup();
    } finally {
      await db.destroy();
      await admin.initialize();
      try {
        await admin.query('DROP DATABASE ' + config.namespace);
      } finally {
        await admin.destroy();
      }
    }
  });
  await db.runMigrations();
  return { config, db, cleanups };
}
