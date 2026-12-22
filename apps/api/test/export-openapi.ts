import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { configureHttp } from '../src/http';
import { settings } from '../src/settings';

// Preview scans the real module graph without instantiating infrastructure providers.
async function exportContract() {
  const config = settings('cloud', {
    DATABASE_URL: 'postgres://invalid.invalid/unused',
    JWT_SECRET: 'offline-preview-only'.repeat(2),
    DOCTOR_PASSWORD: 'unused',
    SECOND_PASSWORD: 'unused',
    DESK_PASSWORD: 'unused',
    ADMIN_PASSWORD: 'unused',
  });
  const app = await NestFactory.create(AppModule.register(config), {
    preview: true,
    logger: false,
    abortOnError: false,
  });
  try {
    const document = configureHttp(app, config.secure);
    process.stdout.write(JSON.stringify(document));
  } finally {
    await app.close();
  }
}

void exportContract();
