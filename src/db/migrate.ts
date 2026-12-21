import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { settings } from '../settings';
import { databaseOptions } from './schema';

async function migrate() {
  const db = await new DataSource(databaseOptions(settings('postgres').database)).initialize();
  try {
    const applied = await db.runMigrations();
    console.log(
      'Applied migrations:',
      applied.map((m) => m.name),
    );
  } finally {
    await db.destroy();
  }
}
void migrate();
