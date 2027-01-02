import { devE2e } from './access/dev-e2e';
import { assertDevDatabase } from './access/projection/schema';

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
  const durable = env.CAREFLOW_NOTIFICATIONS === 'dev';
  const permissions = env.CAREFLOW_AUTHORIZATION;
  if (permissions !== undefined) {
    if (
      permissions !== 'enforce' ||
      !durable ||
      !env.CAREFLOW_OIDC_ISSUER ||
      env.PREVIEW_HOST ||
      env.PREVIEW_ROLE
    )
      throw Error('Enforcement requires hosted private Dev');
    assertDevDatabase(database, 'api');
  }
  if (
    durable &&
    (lab !== 'cloud' ||
      env.PREVIEW_ROLE ||
      env.PREVIEW_HOST ||
      !new URL(database).hostname.endsWith('.ap-southeast-2.rds.amazonaws.com'))
  )
    throw new Error('Persistent workflows require the private Dev database');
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
  function video() {
    if (lab === 'cloud' && env.PREVIEW_ROLE === 'api' && env.PREVIEW_HOST) {
      if (
        !/^pr-[1-9][0-9]{0,8}\.preview\.tronai\.com\.au$/.test(env.PREVIEW_HOST) ||
        !/^[0-9a-f]{64}$/.test(env.PREVIEW_MEDIA_KEY ?? '') ||
        env.VIDEO_PROVIDER ||
        env.LIVEKIT_API_KEY ||
        env.LIVEKIT_API_SECRET ||
        env.LIVEKIT_API_URL ||
        env.LIVEKIT_WS_URL
      )
        throw Error('Invalid preview video config');
      return {
        apiUrl: 'http://127.0.0.1:7880',
        wsUrl: 'wss://' + env.PREVIEW_HOST,
        key: 'preview',
        secret: value('PREVIEW_MEDIA_KEY'),
      };
    }
    if (!care || !env.VIDEO_PROVIDER || env.VIDEO_PROVIDER === 'disabled') return;
    if (env.VIDEO_PROVIDER !== 'livekit' || env.PREVIEW_ROLE)
      throw new Error('Invalid video provider');
    function endpoint(key: string, protocol: string) {
      const input = value(key);
      let url: URL;
      try {
        url = new URL(input);
      } catch {
        throw new Error('Invalid ' + key);
      }
      const local = lab !== 'cloud' && ['localhost', '127.0.0.1'].includes(url.hostname);
      if (
        url.origin !== input ||
        (url.protocol !== protocol + 's:' && !(local && url.protocol === protocol + ':'))
      )
        throw new Error('Invalid ' + key);
      return input;
    }
    const secret = value('LIVEKIT_API_SECRET');
    if (secret.length < 32) throw new Error('LIVEKIT_API_SECRET too short');
    return {
      apiUrl: endpoint('LIVEKIT_API_URL', 'http'),
      wsUrl: endpoint('LIVEKIT_WS_URL', 'ws'),
      key: value('LIVEKIT_API_KEY'),
      secret,
    };
  }
  const samplesRequested =
    (['clinics', 'care'].includes(lab) && args.includes('--sample-schedule')) ||
    (lab === 'cloud' && env.PREVIEW_ROLE === 'api');
  const media = video();
  const speechPeers =
    lab === 'cloud' &&
    !env.PREVIEW_ROLE &&
    env.CAREFLOW_DEV_SPEECH === 'enabled' &&
    media?.apiUrl === 'https://careflow-livekit.careflow-media.svc:8443' &&
    /^wss:\/\/careflow-dev-rtc\.[a-z0-9-]+\.ts\.net$/.test(media.wsUrl);
  const localModel =
    lab === 'care' &&
    media &&
    ['127.0.0.1', 'localhost'].includes(new URL(media.wsUrl).hostname)
      ? env.SCRIBE_MODEL_DIR
      : undefined;
  return {
    oidc: oidcSettings(env, lab),
    enforcePermissions: permissions === 'enforce',
    lab,
    port,
    secure,
    care,
    clinicalFiles:
      (lab === 'care' &&
        env.CAREFLOW_FILES === 'local' &&
        ['127.0.0.1', 'localhost'].includes(new URL(database).hostname)) ||
      (durable && permissions === 'enforce' && env.CAREFLOW_FILES === 'dev'),
    timeline,
    database,
    durable,
    notifications:
      durable ||
      (care &&
        env.CAREFLOW_NOTIFICATIONS === 'local' &&
        ['127.0.0.1', 'localhost'].includes(new URL(database).hostname)),
    video: media,
    speechPeers,
    providers:
      speechPeers && env.CAREFLOW_CLOUD_NOTES === 'oak-astra-v1'
        ? { speech: value('SPEECHMATICS_API_KEY'), notes: value('OPENAI_API_KEY') }
        : undefined,
    scribe: speechPeers
      ? { dir: '/app/models', url: media!.apiUrl.replace('https:', 'wss:') }
      : media && env.PREVIEW_ROLE === 'api' && env.PREVIEW_HOST
        ? { dir: '/app/models', url: 'ws://127.0.0.1:7880' }
        : media && localModel
          ? { dir: localModel, url: media.wsUrl }
          : undefined,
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
// The configured, validated Patient origin is the only source of the tailnet suffix.
export function portalOrigin(origin: string, portal: string) {
  if (portal === 'patient') return origin;
  if (portal !== 'clinician' && portal !== 'support') throw Error('Invalid login portal');
  return origin.replace('https://careflow-dev-web.', 'https://careflow-dev-' + portal + '.');
}

export function oidcSettings(env: NodeJS.ProcessEnv, lab: Lab) {
  const issuer = env.CAREFLOW_OIDC_ISSUER;
  const client = env.CAREFLOW_OIDC_CLIENT_ID,
    secret = env.CAREFLOW_OIDC_CLIENT_SECRET;
  const origin = env.CAREFLOW_OIDC_ORIGIN;
  const signup = env.CAREFLOW_OIDC_PATIENT_SIGNUP;
  const google = env.CAREFLOW_OIDC_GOOGLE;
  if ([signup, google].some((v) => v !== undefined && v !== 'true' && v !== 'false'))
    throw Error('Invalid OIDC option');
  const automation = env.CAREFLOW_DEV_E2E;
  if (
    [issuer, client, secret, origin, signup, google, automation].every((v) => v === undefined)
  )
    return;
  if (
    !issuer ||
    !client ||
    !secret ||
    !origin ||
    env.PREVIEW_ROLE ||
    env.PREVIEW_HOST ||
    !['care', 'cloud'].includes(lab)
  )
    throw Error('Invalid OIDC configuration');
  const local = lab === 'care';
  const loopback = (v: string) => /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(v);
  if (
    !(local && loopback(issuer.slice(0, -1)) && issuer.endsWith('/')) &&
    !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)?\.auth0\.com\/$/.test(issuer)
  )
    throw Error('Invalid OIDC issuer');
  if (
    local
      ? !loopback(origin)
      : !/^https:\/\/careflow-dev-web\.[a-z0-9-]+\.ts\.net$/.test(origin)
  )
    throw Error('Invalid OIDC origin');
  return {
    issuer,
    client,
    secret,
    origin,
    signup: signup === 'true',
    google: google === 'true',
    e2e: devE2e(
      automation,
      google === 'true' && (!local || issuer.startsWith('http://127.0.0.1:')),
      client,
    ),
  };
}
