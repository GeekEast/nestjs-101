import 'reflect-metadata';
import type { NestApplicationOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureHttp } from './http';
import type { Settings } from './settings';

export { VideoConferencePort, LiveKitAdapter } from './video/conference';
export { VideoVisits } from './video/video';
export { Scribe } from './video/scribe';
export { NoteWriter } from './care/note-writer';
export { SpeechLink } from './video/speech-link';
export { SandboxGateway, CheckoutService } from './care/checkout';
export { settings, type Lab, type Settings } from './settings';
export { databaseOptions } from './db/schema';
export { reconcile } from './db/reconcile';
export { publishNext, consumeActivity } from './cloud/delivery';

export async function createApi(config: Settings, options?: NestApplicationOptions) {
  const app = await NestFactory.create(AppModule.register(config), {
    ...options,
    rawBody: !!config.stripe?.signingSecret,
  });
  configureHttp(app, config.secure);
  return app;
}
