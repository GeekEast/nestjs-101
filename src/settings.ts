import 'dotenv/config';

export const labs = [
  'postgres',
  'secure',
  'clinics',
  'care',
  'timeline',
  'distributed',
] as const;
export type Lab = (typeof labs)[number];
export const SETTINGS = Symbol('careflow.settings');

export function settings(mode = process.argv[2] ?? 'postgres', env = process.env) {
  const lab = labs.find((x) => x === mode);
  if (!lab) throw new Error('Select a lab: ' + labs.join(', '));
  const port = Number(env.PORT ?? 3100);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const secure = lab !== 'postgres';
  const care = ['care', 'timeline', 'distributed'].includes(lab);
  const timeline = lab === 'timeline' || lab === 'distributed';
  const distributed = lab === 'distributed';
  function value(key: string, needed = true) {
    if (!needed) return '';
    const v = env[key];
    if (!v) throw new Error('Missing ' + key + '. Run pnpm run setup.');
    return v;
  }
  const jwtSecret = value('JWT_SECRET', secure);
  if (secure && jwtSecret.length < 32) throw new Error('JWT_SECRET too short');
  return {
    lab,
    port,
    secure,
    care,
    timeline,
    distributed,
    namespace: 'careflow',
    database: value('DATABASE_URL'),
    mongo: value('MONGO_URL', timeline),
    nats: value('NATS_URL', distributed),
    rabbit: value('AMQP_URL', distributed),
    jwtSecret,
    passwords: {
      doctor: value('DOCTOR_PASSWORD', secure),
      second: value('SECOND_PASSWORD', secure),
      desk: value('DESK_PASSWORD', secure),
      admin: value('ADMIN_PASSWORD', secure),
    },
  };
}
export type Settings = ReturnType<typeof settings>;
export type WorkerSettings = Pick<Settings, 'namespace' | 'mongo' | 'rabbit' | 'nats'>;
export function workerSettings(env = process.env): WorkerSettings {
  const { MONGO_URL: mongo, AMQP_URL: rabbit, NATS_URL: nats } = env;
  if (!mongo || !rabbit || !nats) throw new Error('Set MONGO_URL, AMQP_URL and NATS_URL');
  return { namespace: 'careflow', mongo, rabbit, nats };
}
