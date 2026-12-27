import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { LiveKitAdapter, settings } from '../src';
import { subscriberToken } from '../src/video/scribe';

const env = {
  DATABASE_URL: 'postgres://localhost/lab',
  JWT_SECRET: randomUUID(),
  DOCTOR_PASSWORD: 'test',
  DESK_PASSWORD: 'test',
  SECOND_PASSWORD: 'test',
  ADMIN_PASSWORD: 'test',
  VIDEO_PROVIDER: 'livekit',
  LIVEKIT_API_KEY: 'test',
  LIVEKIT_API_SECRET: randomUUID(),
};
test('Video is opt-in. Reject partial credentials, shared preview keys and insecure remote origins', () => {
  assert.equal(settings('care', { ...env, VIDEO_PROVIDER: 'disabled' }).video, undefined);
  assert.throws(() => settings('care', env));
  const endpoints = {
    ...env,
    LIVEKIT_API_URL: 'https://example.test',
    LIVEKIT_WS_URL: 'wss://example.test',
  };
  assert.throws(() => settings('care', { ...endpoints, PREVIEW_ROLE: 'api' }));
  assert.throws(() =>
    settings('cloud', { ...endpoints, LIVEKIT_WS_URL: 'ws://localhost:7880' }),
  );
  assert.throws(() =>
    settings('care', { ...endpoints, LIVEKIT_API_URL: 'https://example.test/path' }),
  );
});
test('A preview signs a short-lived subscribe-only ticket for a single room', async () => {
  const preview = {
    ...env,
    VIDEO_PROVIDER: undefined,
    LIVEKIT_API_KEY: undefined,
    LIVEKIT_API_SECRET: undefined,
    PREVIEW_ROLE: 'api',
    PREVIEW_HOST: 'pr-12.preview.tronai.com.au',
    PREVIEW_MEDIA_KEY: 'a'.repeat(64),
  };
  const { video, scribe } = settings('cloud', preview);
  assert.equal(video!.wsUrl, 'wss://' + preview.PREVIEW_HOST);
  assert.equal(scribe!.url, 'ws://127.0.0.1:7880');
  assert.throws(() => settings('cloud', { ...preview, PREVIEW_HOST: 'other.test' }));
  assert.throws(() => settings('cloud', { ...preview, LIVEKIT_API_KEY: 'shared' }));
  const room = randomUUID();
  const jwt = await subscriberToken(video!, room);
  const {
    sub,
    video: grant,
    exp,
  } = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
  assert.equal(sub, 'scribe');
  assert.equal(grant.room, room);
  assert.ok(grant.canSubscribe && grant.roomJoin && !grant.roomAdmin && !grant.roomCreate);
  assert.equal(grant.canPublish, false);
  assert.equal(grant.canPublishData, false);
  assert.ok(exp - Math.floor(Date.now() / 1000) <= 30);
});
test('Only explicitly enabled private Dev uses replicated transcription and internal TLS', () => {
  const dev = {
    ...env,
    LIVEKIT_API_URL: 'https://careflow-livekit.careflow-media.svc:8443',
    LIVEKIT_WS_URL: 'wss://careflow-dev-rtc.example.ts.net',
  };
  assert.equal(settings('cloud', dev).scribe, undefined);
  const enabled = { ...dev, CAREFLOW_DEV_SPEECH: 'enabled' };
  const config = settings('cloud', enabled);
  assert.equal(config.speechPeers, true);
  assert.equal(config.providers, undefined);
  const external = { ...enabled, CAREFLOW_CLOUD_NOTES: 'oak-astra-v1' };
  assert.throws(() => settings('cloud', external), /SPEECHMATICS_API_KEY/);
  const keys = { ...external, OPENAI_API_KEY: 'fixture', SPEECHMATICS_API_KEY: 'fixture' };
  assert.ok(settings('cloud', keys).providers);
  assert.equal(
    settings('cloud', { ...keys, CAREFLOW_DEV_SPEECH: 'disabled' }).providers,
    undefined,
  );
  assert.equal(config.scribe?.url, 'wss://careflow-livekit.careflow-media.svc:8443');
  for (const changes of [
    { LIVEKIT_API_URL: 'https://example.test' },
    { LIVEKIT_WS_URL: 'wss://example.test' },
    { VIDEO_PROVIDER: 'disabled' },
  ])
    assert.equal(settings('cloud', { ...enabled, ...changes }).scribe, undefined);
});
test('Local and hosted configurations use the same scoped one-minute grants', async () => {
  for (const [http, ws] of [
    ['http://127.0.0.1:7880', 'ws://127.0.0.1:7880'],
    ['https://project.example.test', 'wss://project.example.test'],
  ]) {
    const config = settings('care', { ...env, LIVEKIT_API_URL: http, LIVEKIT_WS_URL: ws });
    assert.equal(config.scribe, undefined);
    assert.equal(
      !!settings('care', {
        ...env,
        LIVEKIT_API_URL: http,
        LIVEKIT_WS_URL: ws,
        SCRIBE_MODEL_DIR: 'test',
      }).scribe,
      http.startsWith('http:'),
    );
    const adapter = new LiveKitAdapter(config.video!);
    const room = randomUUID();
    const result = await adapter.issueJoinCredentials(room, 'patient');
    assert.equal(result.serverUrl, ws);
    const payload = JSON.parse(Buffer.from(result.token.split('.')[1], 'base64url').toString());
    assert.equal(payload.sub, 'patient');
    assert.equal(payload.video.room, room);
    assert.equal(payload.video.roomJoin, true);
    assert(
      !payload.video.roomCreate && !payload.video.roomAdmin && !payload.video.canPublishData,
    );
    assert.deepEqual(payload.video.canPublishSources, ['camera', 'microphone']);
    assert(payload.exp - Math.floor(Date.now() / 1000) <= 60);
  }
});
