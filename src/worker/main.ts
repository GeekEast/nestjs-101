import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { workerSettings } from '../settings';
import { WorkerModule } from './worker.module';

async function start() {
  const worker = await NestFactory.createApplicationContext(
    WorkerModule.register(workerSettings()),
  );
  worker.enableShutdownHooks();
  console.log('CareFlow activity consumer and waiting room ready');
}

void start();
