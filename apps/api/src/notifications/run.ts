import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { databaseOptions } from '../db/schema';
import { settings } from '../settings';
import { serve } from './worker';

async function run() {
  const url = settings('postgres').database;
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname))
    throw Error('Local database required');
  const stop = new AbortController();
  process.once('SIGTERM', () => stop.abort());
  process.once('SIGINT', () => stop.abort());
  const db = await new DataSource(databaseOptions(url)).initialize();
  try {
    await serve(db, stop.signal, undefined, undefined, process.env.CAREFLOW_FILES === 'local');
  } finally {
    await db.destroy();
  }
}
void run().catch(() => {
  console.error('Check the local notification services and migrations.');
  process.exitCode = 1;
});
