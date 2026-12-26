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
  // Existing private Dev secrets use the old name. It no longer enables simulation.
  const billingMode =
    lab === 'cloud' && env.BILLING_MODE === 'dual-sandbox'
      ? 'stripe-sandbox'
      : (env.BILLING_MODE ??
        (lab === 'cloud' && env.STRIPE_SECRET_KEY ? 'stripe-sandbox' : 'simulated'));
  const stripe = care && billingMode === 'stripe-sandbox';
  if (!['simulated', 'stripe-sandbox'].includes(billingMode))
    throw new Error('Invalid BILLING_MODE');
  function sandbox() {
    if (env.PREVIEW_ROLE) throw new Error('Stripe is unavailable in Preview');
    const key = value('STRIPE_SECRET_KEY');
    const polling = lab === 'cloud';
    const signingSecret = value('STRIPE_WEBHOOK_SECRET', !polling);
    const origin = value('PATIENT_ORIGIN');
    const url = new URL(origin);
    if (
      !/^[sr]k_test_[a-zA-Z0-9]+$/.test(key) ||
      (polling ? !key.startsWith('rk_test_') : !/^whsec_[a-zA-Z0-9]+$/.test(signingSecret))
    )
      throw new Error('Stripe requires sandbox credentials');
    if (
      url.origin !== origin ||
      !(
        url.protocol === 'https:' ||
        (lab !== 'cloud' &&
          url.protocol === 'http:' &&
          ['127.0.0.1', 'localhost'].includes(url.hostname))
      )
    )
      throw new Error('Expected an HTTPS or loopback PATIENT_ORIGIN');
    return { key, signingSecret, origin, polling };
  }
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
    stripe: stripe ? sandbox() : undefined,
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
