import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule, protectedLab } from './app.module';
import { configureHttp } from './http';
import { settings } from './settings';

async function start() {
  const config = settings();
  const app = await NestFactory.create(AppModule.register(config));
  configureHttp(app, protectedLab(config));
  app.enableShutdownHooks();
  await app.listen(config.port, '127.0.0.1');
  console.log(`CareFlow (${config.lab}) http://127.0.0.1:${config.port}/docs`);
}

void start();
