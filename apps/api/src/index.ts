import 'reflect-metadata';
import type { NestApplicationOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureHttp } from './http';
import type { Settings } from './settings';

export {
  AccountDirectory,
  PlatformAccount,
  type OrganizationMembership,
} from './access/accounts';
export {
  Authorization,
  claimsFor,
  type PermissionCheck,
  type AuthorizationPort,
} from './access/authorization';
export { SpiceDB, ref, member, tuple } from './access/projection/graph';
export { AuthorizationProjection } from './access/projection/sync';
export async function startAuthorizationWorker(
  address: string,
  projection: import('./access/projection/sync').AuthorizationProjection,
) {
  const { startAuthorizationWorker: start } = await import('./access/projection/worker');
  return start(address, projection);
}
export type { Actor, Appointment } from './appointments/domain';
export { VideoConferencePort, LiveKitAdapter } from './video/conference';
export { VideoVisits } from './video/video';
export { Scribe } from './video/scribe';
export { NoteWriter } from './care/note-writer';
export { SpeechLink } from './video/speech-link';
export { processFiles, scanFile } from './clinical-files/scanner';
export { reconcileRefunds } from './continuity/refunds';
export { SandboxGateway, CheckoutService } from './care/checkout';
export { settings, type Lab, type Settings } from './settings';
export { databaseOptions } from './db/schema';
export { activities as notificationActivities } from './notifications/activities';
export { forward as forwardNotification } from './notifications/bridge';
export { reconcile } from './db/reconcile';
export { publishNext, consumeActivity } from './cloud/delivery';

export async function createApi(
  config: Settings,
  options?: NestApplicationOptions,
  graph?: import('./access/projection/graph').SpiceDB,
) {
  const app = await NestFactory.create(AppModule.register(config, graph), {
    ...options,
    rawBody: !!config.stripe?.signingSecret,
  });
  configureHttp(app, config.secure);
  return app;
}

export async function runFileWorker(
  db: import('typeorm').DataSource,
  stop: AbortSignal,
  queue: string,
) {
  const { serveFiles } = await import('./notifications/worker');
  await serveFiles(db, stop, queue);
}

export async function runNotifications(
  db: import('typeorm').DataSource,
  stop: AbortSignal,
  queue: string,
  files = false,
) {
  const { serve } = await import('./notifications/worker');
  await serve(db, stop, queue, undefined, files);
}
