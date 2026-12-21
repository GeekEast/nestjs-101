import type { Channels } from '@careflow/contracts';

export const SETTINGS = Symbol('careflow.worker.settings');
export interface WorkerSettings extends Channels {
  mongo: string;
}
export function workerSettings(env = process.env): WorkerSettings {
  const { MONGO_URL: mongo, AMQP_URL: rabbit, NATS_URL: nats } = env;
  if (!mongo || !rabbit || !nats) throw new Error('Set MONGO_URL, AMQP_URL and NATS_URL');
  return { namespace: 'careflow', mongo, rabbit, nats };
}
