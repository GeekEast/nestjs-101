import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import request from 'supertest';
import { api } from './support';
import { clinic } from './clinic';
import { settings } from '@careflow/api';

test('[IAM-008] only the original browser can redeem a bound login once, on either replica', async (t) => {
  const { db, register, config, cleanups } = await clinic(t, 'care');
  const patient = await register();
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const client = randomUUID(),
    secret = randomUUID(),
    sub = randomUUID(),
    origin = 'http://127.0.0.1:5173';
  const codes = new Map<string, URLSearchParams>();
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/.well-known/openid-configuration')
      return res.end(
        JSON.stringify({
          issuer,
          authorization_endpoint: issuer + 'authorize',
          token_endpoint: issuer + 'token',
          jwks_uri: issuer + 'keys',
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
        }),
      );
    if (req.url === '/keys')
      return res.end(
        JSON.stringify({
          keys: [
            { ...publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256', use: 'sig' },
          ],
        }),
      );
    let dataText = '';
    for await (const part of req) dataText += part;
    const body = new URLSearchParams(dataText);
    const code = body.get('code') || '',
      params = codes.get(code);
    codes.delete(code);
    if (
      req.url !== '/token' ||
      !params ||
      body.get('client_id') !== client ||
      body.get('client_secret') !== secret ||
      body.get('redirect_uri') !== origin + '/api/auth/oidc/callback' ||
      createHash('sha256')
        .update(body.get('code_verifier') || '')
        .digest('base64url') !== params.get('code_challenge')
    ) {
      res.statusCode = 400;
      return res.end('{}');
    }
    const iat = Math.floor(Date.now() / 1000);
    const encode = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const data =
      encode({ alg: 'RS256', kid: 'test' }) +
      '.' +
      encode({
        iss: issuer,
        sub,
        aud: params.get('testAudience') ?? client,
        iat,
        exp: iat + 90,
        nonce: params.get('nonce'),
        role: 'admin',
      });
    const signature = sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url');
    res.end(
      JSON.stringify({
        access_token: randomUUID(),
        token_type: 'Bearer',
        id_token: data + '.' + (params.has('testBadSignature') ? 'AAAA' : signature),
      }),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const issuer = 'http://127.0.0.1:' + address.port + '/';
  const env = {
    DATABASE_URL: config.database,
    JWT_SECRET: randomUUID(),
    DOCTOR_PASSWORD: randomUUID(),
    SECOND_PASSWORD: randomUUID(),
    DESK_PASSWORD: randomUUID(),
    ADMIN_PASSWORD: randomUUID(),
    CAREFLOW_OIDC_CLIENT_ID: client,
    CAREFLOW_OIDC_CLIENT_SECRET: secret,
    CAREFLOW_OIDC_ISSUER: issuer,
    CAREFLOW_OIDC_ORIGIN: origin,
  };
  const opts = settings('care', env, []);
  const hosts = await Promise.all([api(opts), api(opts)]);
  cleanups.push(...hosts.map((a) => () => a.close()));
  const [http, peer] = hosts.map((a) => request(a.getHttpServer()));
  const header = 'x-careflow-portal';
  const start = (portal = 'patient', site = 'north') =>
    http
      .post('/auth/oidc/start')
      .set('Origin', origin)
      .set(header, portal)
      .set('x-clinic', site);
  await http.post('/patients/').send({}).expect(403);
  await start().set('Origin', 'https://unrelated.invalid').expect(403);
  for (const url of ['/auth/token', '/auth/session'])
    await http
      .post(url)
      .send({ handle: patient.handle, password: patient.password })
      .expect(401);
  await http.get('/auth/session').expect('X-CareFlow-Sign-In', 'oidc').expect(401);
  await db.query(
    'INSERT INTO oidc_members (issuer,subject,clinic,member_id) VALUES($1,$2,$3,$4)',
    [issuer, sub, 'north', patient.id],
  );
  const launch = async (portal = 'patient', site = 'north') => {
    const entry = await start(portal, site).expect(201);
    const params = new URL(entry.body.url).searchParams;
    assert.equal(params.get('code_challenge_method'), 'S256');
    assert.equal(params.get('scope'), 'openid');
    const code = randomUUID();
    codes.set(code, params);
    const cookie = entry.headers['set-cookie'][0].split(';')[0];
    const url = '/auth/oidc/callback?code=' + code + '&state=' + params.get('state');
    return { cookie, url, params, finish: () => peer.get(url).set('Cookie', cookie) };
  };
  const bad = await launch();
  bad.params.set('nonce', randomUUID());
  await bad.finish().expect(401);
  for (const field of ['testBadSignature', 'testAudience']) {
    const invalid = await launch();
    invalid.params.set(field, randomUUID());
    await invalid.finish().expect(401);
    await invalid.finish().expect(401);
  }
  await (await launch('support')).finish().expect(403);
  await (await launch('patient', 'south')).finish().expect(403);
  const login = await launch();
  await peer.get(login.url).expect(401);
  await peer
    .get(login.url + 'changed')
    .set('Cookie', login.cookie)
    .expect(401);
  const r = await login
    .finish()
    .expect('Server-Timing', /^handler;/)
    .expect(303);
  assert.equal(r.headers.location, origin + '/patient?clinic=north');
  await login.finish().expect(401);
  const session = (r.headers['set-cookie'] as unknown as string[]).find((v) =>
    v.startsWith('sid-patient='),
  )!;
  assert.match(session, /HttpOnly/);
  assert.match(session, /SameSite=Strict/);
  const read = () =>
    http.get('/auth/session').set(header, 'patient').set('Cookie', session.split(';')[0]);
  const user = await read().expect(200);
  assert.equal(user.body.role, 'patient');
  assert.equal(user.body.id, patient.id);
  await db.query('DELETE FROM oidc_members WHERE member_id=$1', [patient.id]);
  await read().expect(401);
});
