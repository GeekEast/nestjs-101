import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { TestContext } from 'node:test';
import { DataSource } from 'typeorm';
import { AppModule, protectedLab } from '../src/app.module';
import { databaseOptions } from '../src/db/schema';
import { configureHttp } from '../src/http';
import { Lab, settings, Settings } from '../src/settings';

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
      AMQP_URL: 'amqp://careflow:local@127.0.0.1:15673',
      MONGO_URL: 'mongodb://127.0.0.1:37017/' + namespace,
      NATS_URL: 'nats://127.0.0.1:14222',
    }),
    namespace,
  };
}

export async function api(config: Settings) {
  const app = await NestFactory.create(AppModule.register(config), {
    logger: false,
    abortOnError: false,
  });
  configureHttp(app, protectedLab(config));
  await app.init();
  return app;
}

export async function isolatedDatabase(t: TestContext, lab: Lab) {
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
  const db = await new DataSource(databaseOptions(config.database)).initialize();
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
