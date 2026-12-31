import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import request from 'supertest';
import { api } from './support';
import { clinic } from './clinic';
import { settings } from '@careflow/api';

async function hosted(t: TestContext, signup = false, automation = false) {
  const e2e = {
    client: randomUUID(),
    secret: randomUUID(),
    patient: 'auth0|' + randomUUID(),
    clinician: 'auth0|' + randomUUID(),
    peer: 'auth0|' + randomUUID(),
    peer_north: randomUUID(),
    support: 'auth0|' + randomUUID(),
    manager: 'auth0|' + randomUUID(),
    patient_north: randomUUID(),
    patient_south: randomUUID(),
    clinician_north: randomUUID(),
    support_north: randomUUID(),
    manager_north: randomUUID(),
  };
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
    const automated = params?.get('client_id') === e2e.client;
    if (
      req.url !== '/token' ||
      !params ||
      body.get('client_id') !== (automated ? e2e.client : client) ||
      body.get('client_secret') !== (automated ? e2e.secret : secret) ||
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
        sub: params.get('testSubject') ?? sub,
        aud: params.get('testAudience') ?? (automated ? e2e.client : client),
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
    CAREFLOW_OIDC_PATIENT_SIGNUP: String(signup),
    CAREFLOW_OIDC_GOOGLE: String(signup),
    ...(automation && { CAREFLOW_DEV_E2E: JSON.stringify(e2e) }),
  };
  const opts = settings('care', env, []);
  const hosts = await Promise.all([api(opts), api(opts)]);
  cleanups.push(...hosts.map((a) => () => a.close()));
  const [http, peer] = hosts.map((a) => request(a.getHttpServer()));
  const header = 'x-careflow-portal';
  const start = (portal = 'patient', site = 'north') => {
    const request = http.post('/auth/oidc/start').set('Origin', origin).set(header, portal);
    return site === 'account' ? request : request.set('x-clinic', site);
  };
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
  const launch = async (
    portal = 'patient',
    site = 'north',
    google: boolean | 'dev-e2e' = false,
  ) => {
    const entry = await start(portal, site)
      .query(google ? { connection: google === true ? 'google-oauth2' : google } : {})
      .expect(201);
    const params = new URL(entry.body.url).searchParams;
    assert.equal(params.get('code_challenge_method'), 'S256');
    assert.equal(params.get('scope'), 'openid');
    const code = randomUUID();
    codes.set(code, params);
    const cookie = (entry.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('careflow-login='))!
      .split(';')[0];
    const url = '/auth/oidc/callback?code=' + code + '&state=' + params.get('state');
    return { cookie, url, params, finish: () => peer.get(url).set('Cookie', cookie) };
  };
  return {
    db,
    http,
    peer,
    header,
    patient,
    origin,
    start,
    launch,
    issuer,
    sub,
    opts,
    e2e,
    env,
  };
}

test('[IAM-008] hosted Support binds the start and single-use callback to its own private host', async (t) => {
  const { opts, start, peer } = await hosted(t);
  // Exercise the cloud host and cookie policy with the disposable local issuer.
  const patient = 'careflow-dev-web.example.ts.net';
  const support = 'careflow-dev-support.example.ts.net';
  Object.assign(opts, { lab: 'cloud', oidc: { ...opts.oidc, origin: 'https://' + patient } });
  const begin = (host: string, origin = host) =>
    start('support')
      .set('Host', host)
      .set('Origin', 'https://' + origin);
  await begin(patient).expect(403);
  await begin(patient, support).expect(403);
  await begin(support, patient).expect(403);
  const entry = await begin(support).expect(201);
  const params = new URL(entry.body.url).searchParams;
  assert.equal(params.get('redirect_uri'), 'https://' + support + '/api/auth/oidc/callback');
  const binding = (entry.headers['set-cookie'] as unknown as string[]).find((c) =>
    c.startsWith('__Host-careflow-login='),
  )!;
  assert.match(binding, /; Secure/);
  const finish = (host: string) =>
    peer
      .get('/auth/oidc/callback')
      .query({ code: randomUUID(), state: params.get('state') })
      .set('Cookie', binding.split(';')[0])
      .set('Host', host);
  await finish(patient).expect(403);
  await finish(support).expect(401);
});
test('[IAM-008] only the original browser can redeem a bound login once, on either replica', async (t) => {
  const { db, http, peer, header, patient, origin, start, launch } = await hosted(t);
  await start().query({ connection: 'google-oauth2' }).expect(403);
  const unknown = await launch();
  unknown.params.set('testSubject', randomUUID());
  await unknown.finish().expect(403);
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

test('[IAM-009] only a verified new patient can finish once across replicas', async (t) => {
  const { db, http, peer, header, patient, origin, start, launch } = await hosted(t, true);
  await (await launch('patient', 'south')).finish().expect(403);
  await http
    .get('/auth/session')
    .set(header, 'patient')
    .expect('X-CareFlow-Signup', 'patient')
    .expect('X-CareFlow-Google', 'enabled')
    .expect(401);
  await start('clinician').query({ connection: 'google-oauth2' }).expect(403);
  await start().query({ connection: 'unknown' }).expect(403);
  const fresh = 'google-oauth2|' + randomUUID();
  for (const portal of ['clinician', 'support']) {
    const staff = await launch(portal);
    staff.params.set('testSubject', fresh);
    await staff.finish().expect(403);
  }
  const begin = async (subject: string) => {
    const attempt = await launch('patient', 'north', true);
    assert.equal(attempt.params.get('connection'), 'google-oauth2');
    attempt.params.set('testSubject', subject);
    const response = await attempt.finish().expect(303);
    const location = new URL(response.headers.location);
    const flow = location.searchParams.get('setup');
    assert.ok(flow);
    assert.equal(location.pathname, '/patient');
    assert.equal(location.searchParams.get('clinic'), 'north');
    const cookies = response.headers['set-cookie'] as unknown as string[];
    assert.ok(!cookies.some((c) => c.startsWith('sid-patient=')));
    const cookie = cookies.find((c) => c.startsWith('careflow-setup='))!;
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    return { cookie: cookie.split(';')[0], flow };
  };
  const submit = (proof: { cookie: string; flow: string }, host = http) =>
    host
      .post('/auth/oidc/enroll')
      .set('Origin', origin)
      .set(header, 'patient')
      .set('x-clinic', 'north')
      .set('Cookie', proof.cookie);
  const a = await begin(fresh),
    b = await begin(fresh);
  const body = { flow: a.flow, name: '  River Demo  ' };
  await submit(a).set('Origin', 'https://wrong.invalid').send(body).expect(403);
  await submit(a).set(header, 'clinician').send(body).expect(403);
  await submit(a).set('x-clinic', 'south').send(body).expect(401);
  await submit(a)
    .send({ ...body, role: 'admin' })
    .expect(400);
  await submit(a)
    .send({ ...body, name: '   ' })
    .expect(400);
  await submit(b).send(body).expect(401);
  const count = async () =>
    Number((await db.query("SELECT count(*) AS n FROM members WHERE role='patient'"))[0].n);
  const prior = await count();
  const results = await Promise.all([
    submit(a).send(body),
    submit(b, peer).send({ ...body, flow: b.flow }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [204, 401]);
  assert.equal(await count(), prior + 1);
  const cookie = (
    results.find((r) => r.status === 204)!.headers['set-cookie'] as unknown as string[]
  )
    .find((c) => c.startsWith('sid-patient='))!
    .split(';')[0];
  const profile = await peer
    .get('/auth/session')
    .set(header, 'patient')
    .set('Cookie', cookie)
    .expect(200);
  assert.equal(profile.body.name, 'River Demo');
  assert.equal(profile.body.role, 'patient');
  assert.notEqual(profile.body.id, patient.id);
  await submit(a).send(body).expect(401);
  await submit(b)
    .send({ ...body, flow: b.flow })
    .expect(401);
  const returning = await launch();
  returning.params.set('testSubject', fresh);
  await returning
    .finish()
    .expect('Location', origin + '/patient?clinic=north')
    .expect(303);
  const otherClinic = await launch('patient', 'south');
  otherClinic.params.set('testSubject', fresh);
  await otherClinic.finish().expect(403);
  const expired = await begin('google-oauth2|' + randomUUID());
  await db.query("UPDATE oidc_signup SET expires_at=now()-interval '1 minute'");
  await submit(expired)
    .send({ ...body, flow: expired.flow })
    .expect(401);
  assert.equal(await count(), prior + 1);
});

test('[IAM-010] Google-only patients cannot fall back to passwords, staff retain hosted access', async (t) => {
  const { db, http, header, patient, origin, launch, issuer, sub } = await hosted(t, true);
  const mapped = await launch();
  assert.equal(mapped.params.get('connection'), 'google-oauth2');
  await mapped.finish().expect(403);
  const unknown = await launch('patient', 'north', true);
  unknown.params.set('testSubject', 'auth0|' + randomUUID());
  await unknown.finish().expect(403);
  const prior = randomUUID();
  const hash = (v: string) => createHash('sha256').update(v).digest('hex');
  await db.query(
    "INSERT INTO sessions(digest,clinic,member_id,expires_at,issuer,subject) VALUES ($1,'north',$2,now()+interval '10 minutes',$3,$4)",
    [hash(prior), patient.id, issuer, sub],
  );
  await http
    .get('/auth/session')
    .set(header, 'patient')
    .set('Cookie', 'sid-patient=' + prior)
    .expect(401);
  const proof = randomUUID(),
    flow = randomUUID();
  const legacy = 'auth0|' + randomUUID();
  await db.query(
    "INSERT INTO oidc_signup(binding,issuer,subject,clinic) VALUES ($1,$2,$3,'north')",
    [hash(proof + ':' + flow), issuer, legacy],
  );
  const count = async () =>
    Number((await db.query("SELECT count(*) AS n FROM members WHERE role='patient'"))[0].n);
  const before = await count();
  await http
    .post('/auth/oidc/enroll')
    .set(header, 'patient')
    .set('Origin', origin)
    .set('Cookie', 'careflow-setup=' + proof)
    .send({ flow, name: 'River Demo' })
    .expect(403);
  assert.equal(await count(), before);
  assert.deepEqual(
    await db.query("SELECT member_id FROM oidc_members WHERE issuer=$1 AND clinic='north'", [
      issuer,
    ]),
    [{ member_id: patient.id }],
  );
  for (const [portal, handle] of [
    ['clinician', 'doctor'],
    ['support', 'desk'],
  ]) {
    const staffSub = 'auth0|' + randomUUID();
    await db.query(
      "INSERT INTO oidc_members(issuer,subject,clinic,member_id) SELECT $1,$2,clinic,id FROM members WHERE clinic='north' AND handle=$3",
      [issuer, staffSub, handle],
    );
    const staff = await launch(portal);
    assert.equal(staff.params.has('connection'), false);
    staff.params.set('testSubject', staffSub);
    const result = await staff.finish().expect(303);
    const cookie = (result.headers['set-cookie'] as unknown as string[])
      .find((v) => v.startsWith('sid-' + portal + '='))!
      .split(';')[0];
    const session = await http
      .get('/auth/session')
      .set(header, portal)
      .set('Cookie', cookie)
      .expect(200);
    assert.equal(session.body.handle, handle);
  }
});

test('[IAM-009] [IAM-015] verified sign-up is clinic-free and only a confirmed service opens a hosted membership', async (t) => {
  const { http, peer, db, header, origin, launch, issuer, opts } = await hosted(t, true);
  const subject = 'google-oauth2|' + randomUUID();
  const login = async () => {
    const attempt = await launch('patient', 'account', true);
    attempt.params.set('testSubject', subject);
    return attempt.finish().expect(303);
  };
  const cookie = (response: { headers: Record<string, unknown> }, name: string) =>
    (response.headers['set-cookie'] as string[])
      .find((c) => c.startsWith(name + '='))!
      .split(';')[0];
  const setup = await login();
  const url = new URL(setup.headers.location);
  assert.equal(url.searchParams.has('clinic'), false);
  const enroll = () =>
    peer
      .post('/auth/oidc/enroll')
      .set('Origin', origin)
      .set(header, 'patient')
      .set('Cookie', cookie(setup, 'careflow-setup'))
      .send({ flow: url.searchParams.get('setup'), name: 'Lake Demo' });
  const concurrent = await Promise.all([enroll(), enroll()]);
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [204, 401]);
  assert.equal(
    (
      await db.query('SELECT id FROM patient_accounts WHERE issuer=$1 AND subject=$2', [
        issuer,
        subject,
      ])
    ).length,
    1,
  );
  await enroll().expect(401);
  const bindings = () =>
    db.query('SELECT clinic FROM oidc_members WHERE issuer=$1 AND subject=$2 ORDER BY clinic', [
      issuer,
      subject,
    ]);
  assert.deepEqual(await bindings(), []);
  const next = await login();
  assert.equal(next.headers.location, origin + '/patient');
  const proof = cookie(next, 'sid-patient');
  const read = (url: string) => peer.get(url).set(header, 'patient').set('Cookie', proof);
  const from = (await read('/auth/session').expect(202)).body.id;
  const option = (await read('/auth/services').expect(200)).body[1].services[0].options[0];
  assert.ok(opts.oidc);
  opts.oidc.signup = false;
  await peer
    .post('/auth/workspace')
    .set(header, 'patient')
    .set('Cookie', proof)
    .send({ clinic: 'south', from, optionId: option.id, quote: option.quote, join: true })
    .expect(403);
  assert.deepEqual(await bindings(), []);
  opts.oidc.signup = true;
  await peer
    .post('/auth/workspace')
    .set(header, 'patient')
    .set('Cookie', proof)
    .send({ clinic: 'south', from, optionId: option.id, quote: option.quote, join: true })
    .expect(204);
  await read('/auth/session').expect(401);
  assert.deepEqual(await bindings(), [{ clinic: 'south' }]);
  const active = await login();
  assert.equal(active.headers.location, origin + '/patient?clinic=south');
  await http
    .get('/auth/session')
    .set(header, 'patient')
    .set('Cookie', cookie(active, 'sid-patient'))
    .expect(200)
    .expect((r) => assert.deepEqual(r.body.workplaces, ['south']));
});

test('[IAM-016] unscoped staff sign-in filters by portal and rechecks destination and active issuer bindings', async (t) => {
  const { db, http, header, launch, issuer } = await hosted(t, true);
  const subject = 'auth0|' + randomUUID();
  await db.query(
    "INSERT INTO oidc_members(issuer,subject,clinic,member_id) SELECT $1,$2,clinic,id FROM members WHERE handle='doctor'",
    [issuer, subject],
  );
  const launchStaff = async (portal: string) => {
    const login = await launch(portal, 'account');
    login.params.set('testSubject', subject);
    return login;
  };
  await (await launchStaff('support')).finish().expect(403);
  const response = await (await launchStaff('clinician')).finish().expect(303);
  const cookie = (r: { headers: Record<string, unknown> }) =>
    (r.headers['set-cookie'] as string[])
      .find((c) => c.startsWith('sid-clinician='))!
      .split(';')[0];
  const session = (key: string) =>
    http.get('/auth/session').set(header, 'clinician').set('Cookie', key);
  const north = cookie(response);
  const member = (await session(north).expect(200)).body;
  assert.deepEqual(member.workplaces, ['north', 'south']);
  const swapped = await http
    .post('/auth/workspace')
    .set(header, 'clinician')
    .set('Cookie', north)
    .send({ from: member.id, clinic: 'south' })
    .expect(204);
  await session(north).expect(401);
  const south = cookie(swapped);
  const next = (await session(south).expect(200)).body;
  assert.equal(next.clinic, 'south');
  await db.query("DELETE FROM oidc_members WHERE subject=$1 AND clinic='north'", [subject]);
  await http
    .post('/auth/workspace')
    .set(header, 'clinician')
    .set('Cookie', south)
    .send({ from: next.id, clinic: 'north' })
    .expect(403);
  await db.query('DELETE FROM oidc_members WHERE subject=$1', [subject]);
  await session(south).expect(401);
});

test('[IAM-017] the E2E client is opt-in, pinned to Dev and cannot reuse the normal client', async (t) => {
  const { start, env, e2e } = await hosted(t, true);
  await start('patient', 'account').query({ connection: 'dev-e2e' }).expect(403);
  const opts = { ...env, CAREFLOW_DEV_E2E: JSON.stringify(e2e) };
  const legacy = {
    ...e2e,
    peer: undefined,
    peer_north: undefined,
    manager: undefined,
    manager_north: undefined,
  };
  const old = settings('care', { ...env, CAREFLOW_DEV_E2E: JSON.stringify(legacy) }, []).oidc!
    .e2e!;
  assert.ok(old.resolve('support', e2e.support));
  assert.equal(old.resolve('clinician', e2e.peer), undefined);
  const prior = { ...e2e, peer: undefined, peer_north: undefined };
  const existing = settings('care', { ...env, CAREFLOW_DEV_E2E: JSON.stringify(prior) }, [])
    .oidc!.e2e!;
  assert.ok(existing.resolve('support', e2e.manager));
  assert.ok(existing.resolve('clinician', e2e.clinician));
  assert.equal(existing.resolve('clinician', e2e.peer), undefined);
  assert.equal(old.resolve('support', e2e.manager), undefined);
  for (const change of [
    { CAREFLOW_DEV_E2E: JSON.stringify({ ...e2e, peer: undefined }) },
    { CAREFLOW_DEV_E2E: JSON.stringify({ ...e2e, peer_north: undefined }) },
    { CAREFLOW_DEV_E2E: JSON.stringify({ ...e2e, peer: e2e.clinician }) },
    { CAREFLOW_DEV_E2E: JSON.stringify({ ...e2e, peer_north: e2e.clinician_north }) },
    { CAREFLOW_DEV_E2E: JSON.stringify({ ...e2e, peer_south: randomUUID() }) },
    { CAREFLOW_DEV_E2E: JSON.stringify({ ...e2e, manager: undefined }) },
    { CAREFLOW_DEV_E2E: JSON.stringify({ ...e2e, manager_north: undefined }) },
    { CAREFLOW_DEV_E2E: JSON.stringify({ ...e2e, manager: e2e.support }) },
    { CAREFLOW_DEV_E2E: JSON.stringify({ ...e2e, manager_north: e2e.clinician_north }) },
    { CAREFLOW_OIDC_GOOGLE: 'false' },
    { CAREFLOW_OIDC_CLIENT_ID: e2e.client },
    { CAREFLOW_DEV_E2E: JSON.stringify({ ...e2e, support: e2e.patient }) },
    { CAREFLOW_DEV_E2E: JSON.stringify({ ...e2e, patient_south: e2e.patient_north }) },
    { CAREFLOW_DEV_E2E: '{broken' },
    { CAREFLOW_OIDC_ISSUER: 'https://example.auth0.com/' },
    { PREVIEW_HOST: 'preview.invalid' },
  ])
    assert.throws(() => settings('care', { ...opts, ...change }, []), /Invalid (Dev E2E|OIDC)/);
});

test('[IAM-017] dedicated client, issuer binding, portal and synthetic membership must agree across replicas', async (t) => {
  const { db, launch, issuer, start, header, http, e2e, env, opts, patient } = await hosted(
    t,
    true,
    true,
  );
  const enter = async (portal: string, subject: string) => {
    const attempt = await launch(portal, 'account', 'dev-e2e');
    assert.equal(attempt.params.get('connection'), 'CareFlow-Dev-E2E');
    assert.equal(attempt.params.get('client_id'), e2e.client);
    attempt.params.set('testSubject', subject);
    return attempt;
  };
  const current = (portal: string, key: string) =>
    http.get('/auth/session').set(header, portal).set('Cookie', key);
  const readCookie = (res: { headers: Record<string, unknown> }, portal: string) =>
    (res.headers['set-cookie'] as string[])
      .find((c) => c.startsWith('sid-' + portal + '='))!
      .split(';')[0];
  await start().query({ connection: 'dev-e2e' }).expect(403);
  await (await enter('patient', e2e.patient)).finish().expect(403);
  await (await enter('patient', e2e.support)).finish().expect(403);
  await (await enter('patient', 'google-oauth2|other')).finish().expect(403);
  assert.equal((await db.query('SELECT * FROM oidc_signup')).length, 0);
  const fixtures = [
    ['patient', e2e.patient_north, 'north', 'patient'],
    ['patient', e2e.patient_south, 'south', 'patient'],
    ['clinician', e2e.clinician_north, 'north', 'practitioner'],
    ['support', e2e.support_north, 'north', 'receptionist'],
  ] as const;
  for (const [portal, id, clinic, role] of fixtures) {
    await db.query(
      "INSERT INTO members(id,clinic,role,handle,name,password) VALUES($1,$2,$3,$4,'Test','')",
      [id, clinic, role, 'e2e_' + portal],
    );
    await db.query(
      'INSERT INTO oidc_members(issuer,subject,clinic,member_id) VALUES($1,$2,$3,$4)',
      [issuer, 'dev-e2e:' + e2e.client + ':' + e2e[portal], clinic, id],
    );
  }
  const primary = await launch('patient', 'account');
  primary.params.set('testSubject', e2e.patient);
  await primary.finish().expect(403);
  const spoof = await launch('support', 'account');
  spoof.params.set('testSubject', 'dev-e2e:' + e2e.client + ':' + e2e.support);
  await spoof.finish().expect(401);
  const swapped = await enter('patient', e2e.patient);
  swapped.params.set('testAudience', env.CAREFLOW_OIDC_CLIENT_ID);
  await swapped.finish().expect(401);
  const tampered = await enter('patient', e2e.patient);
  await http
    .get(tampered.url.replace('state=e2e.', 'state='))
    .set('Cookie', tampered.cookie)
    .expect(401);
  for (const [portal, id, site, role] of fixtures) {
    if (site === 'south') continue;
    const attempt = await enter(portal, e2e[portal]);
    const key = readCookie(await attempt.finish().expect(303), portal);
    await attempt.finish().expect(401);
    const me = (await current(portal, key).expect(200)).body;
    assert.equal(me.id, id);
    assert.equal(me.role, role);
    assert.equal('subject' in me, false);
    assert.deepEqual(me.workplaces, portal === 'patient' ? ['north', 'south'] : ['north']);
    const switchTo = () =>
      http
        .post('/auth/workspace')
        .set(header, portal)
        .set('Cookie', key)
        .send({ from: id, clinic: 'south' });
    if (portal === 'patient') {
      const other = readCookie(await switchTo().expect(204), portal);
      await current(portal, key).expect(401);
      assert.equal((await current(portal, other).expect(200)).body.id, e2e.patient_south);
      await db.query('DELETE FROM oidc_members WHERE member_id=$1', [e2e.patient_south]);
      await current(portal, other).expect(401);
    } else {
      await switchTo().expect(403);
      if (portal === 'support') {
        await db.query("UPDATE members SET role='admin' WHERE id=$1", [id]);
        await current(portal, key).expect(401);
        await (await enter('support', e2e.support)).finish().expect(403);
      } else {
        const prior = opts.oidc!.e2e;
        opts.oidc!.e2e = undefined;
        await current(portal, key).expect(401);
        opts.oidc!.e2e = prior;
      }
    }
  }
  await db.query('DELETE FROM oidc_members WHERE member_id=$1', [patient.id]);
  await db.query('UPDATE oidc_members SET member_id=$1 WHERE member_id=$2', [
    patient.id,
    e2e.patient_north,
  ]);
  await (await enter('patient', e2e.patient)).finish().expect(403);
});

test('[IAM-017] North manager and reception share the Support callback but never the same grants', async (t) => {
  const { db, launch, issuer, header, http, e2e, opts, peer } = await hosted(t, true, true);
  const enter = async (portal: string, subject: string, automation = true) => {
    const attempt = await launch(portal, 'account', automation ? 'dev-e2e' : false);
    attempt.params.set('testSubject', subject);
    return attempt;
  };
  await (await enter('support', e2e.manager)).finish().expect(403);
  for (const identity of ['manager', 'support'] as const) {
    const id = identity === 'manager' ? e2e.manager_north : e2e.support_north;
    await db.query(
      "INSERT INTO members(id,clinic,role,handle,name,password) VALUES($1,'north',$2,$3,'Test','')",
      [id, identity === 'manager' ? 'admin' : 'receptionist', 'e2e_' + identity],
    );
    await db.query(
      "INSERT INTO oidc_members(issuer,subject,clinic,member_id) VALUES($1,$2,'north',$3)",
      [issuer, 'dev-e2e:' + e2e.client + ':' + e2e[identity], id],
    );
  }
  await (await enter('patient', e2e.manager)).finish().expect(403);
  await (await enter('clinician', e2e.manager)).finish().expect(403);
  await (await enter('support', e2e.manager, false)).finish().expect(403);
  const cookie = async (subject: string) => {
    const res = await (await enter('support', subject)).finish().expect(303);
    return (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('sid-support='))!
      .split(';')[0];
  };
  const manager = await cookie(e2e.manager);
  const reception = await cookie(e2e.support);
  const team = (key: string, site = 'north') =>
    http.get('/support/staff').set(header, 'support').set('x-clinic', site).set('Cookie', key);
  const roster = await team(manager).expect(200);
  for (const id of [e2e.support_north, e2e.manager_north])
    assert.equal(roster.body.members.find((m: { id: string }) => m.id === id).protected, true);
  await team(reception).expect(403);
  await team(manager, 'south').expect(403);
  await peer
    .post('/support/staff/' + e2e.support_north + '/access')
    .set(header, 'support')
    .set('x-clinic', 'north')
    .set('Cookie', manager)
    .send({ action: 'make_manager', expectedRevision: 1 })
    .expect(403);
  const original = opts.oidc!.e2e;
  opts.oidc!.e2e = undefined;
  await team(manager).expect(401);
  opts.oidc!.e2e = original;
  await db.query("UPDATE members SET role='receptionist' WHERE id=$1", [e2e.manager_north]);
  await team(manager).expect(401);
  await (await enter('support', e2e.manager)).finish().expect(403);
});

test('[IAM-010] enabling Dev smoke keeps normal sign-in on Google and denies test users on that path', async (t) => {
  const { launch, e2e, env, db } = await hosted(t, true, true);
  const normal = await launch('patient', 'account');
  assert.equal(normal.params.get('connection'), 'google-oauth2');
  assert.equal(normal.params.get('client_id'), env.CAREFLOW_OIDC_CLIENT_ID);
  normal.params.set('testSubject', e2e.patient);
  await normal.finish().expect(403);
  assert.equal((await db.query('SELECT * FROM oidc_signup')).length, 0);
  const google = await launch('patient', 'account', true);
  google.params.set('testSubject', 'google-oauth2|' + randomUUID());
  await google.finish().expect(303);
  assert.equal((await db.query('SELECT * FROM oidc_signup')).length, 1);
});

test('[IAM-017] two North clinicians use the same callback with independent grants and revocation', async (t) => {
  const { db, launch, issuer, header, http, e2e, opts, env } = await hosted(t, true, true);
  const enter = async (subject: string, portal = 'clinician', automation = true) => {
    const attempt = await launch(portal, 'account', automation ? 'dev-e2e' : false);
    attempt.params.set('testSubject', subject);
    return attempt;
  };
  await (await enter(e2e.peer)).finish().expect(403);
  for (const key of ['clinician', 'peer'] as const) {
    const id = key === 'peer' ? e2e.peer_north : e2e.clinician_north;
    await db.query(
      "INSERT INTO members(id,clinic,role,handle,name,password) VALUES($1,'north','practitioner',$2,'Test','')",
      [id, 'e2e_' + key],
    );
    await db.query(
      "INSERT INTO oidc_members(issuer,subject,clinic,member_id) VALUES($1,$2,'north',$3)",
      [issuer, 'dev-e2e:' + e2e.client + ':' + e2e[key], id],
    );
  }
  for (const portal of ['patient', 'support'])
    await (await enter(e2e.peer, portal)).finish().expect(403);
  await (await enter(e2e.peer, 'clinician', false)).finish().expect(403);
  const signIn = async (subject: string) => {
    const res = await (await enter(subject)).finish().expect(303);
    return (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('sid-clinician='))!
      .split(';')[0];
  };
  const session = (cookie: string, site = 'north') =>
    http
      .get('/auth/session')
      .set(header, 'clinician')
      .set('x-clinic', site)
      .set('Cookie', cookie);
  const first = await signIn(e2e.clinician);
  const second = await signIn(e2e.peer);
  assert.equal((await session(first).expect(200)).body.id, e2e.clinician_north);
  const me = (await session(second).expect(200)).body;
  assert.equal(me.id, e2e.peer_north);
  assert.deepEqual(me.workplaces, ['north']);
  assert.equal(me.role, 'practitioner');
  await session(second, 'south').expect(403);
  const withoutPeer = { ...e2e, peer: undefined, peer_north: undefined };
  opts.oidc!.e2e = settings(
    'care',
    { ...env, CAREFLOW_DEV_E2E: JSON.stringify(withoutPeer) },
    [],
  ).oidc!.e2e;
  await session(second).expect(401);
  await (await enter(e2e.peer)).finish().expect(403);
  await session(first).expect(200);
});
