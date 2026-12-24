export const labs = ['postgres', 'secure', 'clinics', 'care', 'timeline', 'cloud'] as const;
export type Lab = (typeof labs)[number];
export const SETTINGS = Symbol('careflow.settings');

export function settings(
  mode = process.argv[2] ?? 'postgres',
  env = process.env,
  args = process.argv.slice(3),
) {
  const lab = labs.find((x) => x === mode);
  if (!lab) throw new Error('Select a lab: ' + labs.join(', '));
  const port = Number(env.PORT ?? 3100);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const secure = lab !== 'postgres';
  const timeline = lab === 'timeline';
  const care = ['care', 'timeline', 'cloud'].includes(lab);
  function value(key: string, needed = true) {
    if (!needed) return '';
    const v = env[key];
    if (!v) throw new Error('Missing ' + key + '. Run pnpm run setup.');
    return v;
  }
  const jwtSecret = value('JWT_SECRET', secure);
  if (secure && jwtSecret.length < 32) throw new Error('JWT_SECRET too short');
  const database = value('DATABASE_URL');
  const samplesRequested =
    (['clinics', 'care'].includes(lab) && args.includes('--sample-schedule')) ||
    (lab === 'cloud' && env.PREVIEW_ROLE === 'api');
  return {
    lab,
    port,
    secure,
    care,
    timeline,
    database,
    sampleSchedule:
      samplesRequested && ['127.0.0.1', 'localhost'].includes(new URL(database).hostname),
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
