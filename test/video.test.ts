import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import request from 'supertest';
import {
  Scribe,
  NoteWriter,
  VideoConferencePort,
  VideoVisits,
  SpeechLink,
} from '@careflow/api';
import { setTimeout as delay } from 'node:timers/promises';
import { api, isolatedDatabase } from './support';

async function fixture(
  t: TestContext,
  mode = 'video',
  media = true,
  local = false,
  shared = false,
  external = false,
) {
  const { config, db, cleanups } = await isolatedDatabase(t, 'care');
  const app = await api({
    ...config,
    sampleSchedule: true,
    speechPeers: shared,
    providers: external ? { speech: 'synthetic', notes: 'synthetic' } : undefined,
    scribe: local ? { dir: 'missing-model', url: 'ws://127.0.0.1:1' } : undefined,
    video: !media
      ? undefined
      : {
          apiUrl: 'http://127.0.0.1:7880',
          wsUrl: 'ws://127.0.0.1:7880',
          key: 'test',
          secret: randomUUID(),
        },
  });
  cleanups.push(() => app.close());
  const rooms = app.get(VideoConferencePort);
  if (media) {
    rooms.createRoom = async () => {};
    rooms.closeRoom = async () => {};
  }
  const http = request(app.getHttpServer());
  const login = async (portal: string, handle: string, password: string) => {
    const result = await http
      .post('/auth/session')
      .set('x-careflow-portal', portal)
      .send({ handle, password })
      .expect(201);
    return {
      id: result.body.id as string,
      headers: {
        'x-careflow-portal': portal,
        Cookie: result.headers['set-cookie'][0].split(';')[0],
      },
    };
  };
  const passwd = randomUUID();
  await http
    .post('/patients')
    .send({ handle: 'p_test', name: 'Test', password: passwd })
    .expect(201);
  const p = await login('patient', 'p_test', passwd);
  const d = await login('clinician', 'doctor', config.passwords.doctor);
  const other = await login('clinician', 'second', config.passwords.second);
  const catalog = await http.get('/care-catalogue').set(p.headers).expect(200);
  const option = catalog.body.services[0].options.find(
    (o: { mode: string }) => o.mode === mode,
  );
  const slots = await http
    .get('/slots')
    .set(p.headers)
    .query({ doctorId: d.id, optionId: option.id })
    .expect(200);
  const visit = await http
    .post('/appointments')
    .set(p.headers)
    .send({
      slotId: slots.body[0].id,
      optionId: option.id,
      quote: option.quote,
      patientId: p.id,
    })
    .expect(201);
  const base = '/appointments/' + visit.body.id;
  const arrival = (
    await http
      .post(base + '/check-in')
      .set(p.headers)
      .send({ expectedVersion: 1 })
      .expect(201)
  ).body;
  const act = (who: typeof d, action: string, body = arrival) =>
    http
      .post(base + '/video/' + action)
      .set(who.headers)
      .send(body);
  await http
    .post(base + '/call')
    .set(d.headers)
    .send(arrival)
    .expect(201);
  if (media) await act(d, 'join').expect(409);
  await http
    .post(base + '/start')
    .set(d.headers)
    .query(arrival)
    .expect(201);
  const consent = (who: typeof d, action: string, changes = {}) =>
    http
      .post(base + '/scribe-consent')
      .set(who.headers)
      .send({ ...arrival, action, notice: 'demo-v1', ...changes });
  const state = async (who: typeof d) =>
    (await http.get('/consultation-room').set(who.headers).expect(200)).body[0]?.scribeConsent;
  return {
    app,
    db,
    d,
    p,
    other,
    act,
    rooms,
    http,
    base,
    consent,
    state,
    config,
    cleanups,
    arrival,
  };
}

test('[VID-005 VID-003 VID-004] shared room speech requires separate consent, one clinician mic and private review', async (t) => {
  const { app, http, d, p, other, arrival, act, consent, base, db } = await fixture(
    t,
    'in_person',
    true,
    true,
    false,
    true,
  );
  const notice = { notice: 'room-oak-astra-v1' };
  const ticket = { ...arrival, roomNotice: notice.notice };
  const list = async (who: typeof p) =>
    (await http.get('/consultation-room').set(who.headers).expect(200)).body[0];
  const initial = await list(p);
  assert.equal(initial.location.id, 'harbour');
  assert.equal(initial.roomConsent, 'unrequested');
  assert.equal(initial.video, undefined);
  assert.equal(initial.providerConsent, undefined);
  const scribe = app.get(Scribe);
  let starts = 0;
  scribe.start = async () => {
    starts++;
  };
  await act(d, 'join').expect(409);
  await act(d, 'join', ticket).expect(409);
  await consent(d, 'request', { notice: 'oak-astra-v1' }).expect(409);
  await consent(d, 'request', notice).expect(204);
  await consent(p, 'grant', { notice: 'room-local-v1' }).expect(409);
  await consent(p, 'grant', { ...notice, arrivalId: randomUUID() }).expect(409);
  await consent(p, 'grant', notice).expect(204);
  assert.equal(starts, 0);
  await act(p, 'join', ticket).expect(403);
  await act(other, 'join', ticket).expect(404);
  await act(d, 'join', { ...ticket, arrivalId: randomUUID() }).expect(409);
  const result = await act(d, 'join', ticket).expect(201);
  const grant = JSON.parse(
    Buffer.from(result.body.token.split('.')[1], 'base64url').toString(),
  );
  assert.equal(grant.sub, 'room');
  assert.equal(grant.video.canSubscribe, false);
  assert.deepEqual(grant.video.canPublishSources, ['microphone']);
  await act(d, 'join', ticket).expect(201);
  assert.equal(starts, 1);
  const turns = [{ speaker: 'room' as const, voice: '1-S2', text: 'Synthetic statement' }];
  scribe.read = (_id, _arrival, clinician) => ({
    scribeStatus: 'listening',
    ...(clinician ? { turns, partial: [] } : {}),
  });
  assert.equal((await list(p)).roomTurns, undefined);
  assert.equal((await list(d)).turns, undefined);
  assert.deepEqual((await list(d)).roomTurns, turns);
  const draft = () =>
    http
      .post(base + '/note-drafts')
      .set(d.headers)
      .send({ ...arrival, templateId: 'soap-v1' });
  app.get(NoteWriter).draft = async (_template, source) => {
    assert.deepEqual(source, turns);
    return [{ heading: 'Subjective', text: 'Synthetic draft', sources: turns }];
  };
  assert.equal((await draft().expect(200)).body.sections[0].roomSources[0].voice, '1-S2');
  await consent(p, 'withdraw', notice).expect(204);
  await act(d, 'renew', ticket).expect(409);
  await act(d, 'join', ticket).expect(409);
  await draft().expect(409);
  assert.equal((await list(d)).roomTurns, undefined);
  assert.equal((await db.query('SELECT status FROM appointments'))[0].status, 'in_progress');
});

test('[CLN-006] template revisions belong to one clinician and cannot replace SOAP or authorize speech', async (t) => {
  const { http, d, p, other, base, arrival, db, app, act, consent } = await fixture(
    t,
    'in_person',
    true,
    true,
    false,
    true,
  );
  const path = '/note-templates';
  const data = {
    title: 'Follow-up',
    body: '# Next steps\n[Describe the plan]\n\n**Progress**: [Summarise changes]\n- Review',
  };
  const create = (body: unknown) =>
    http
      .post(path)
      .set(d.headers)
      .send(body as object);
  await http.get(path).set(p.headers).expect(403);
  await http.post(path).set(p.headers).send(data).expect(403);
  for (const bad of [
    { title: ' SOAP ' },
    { title: ' ' },
    { body: ' ' },
    { body: '[missing' },
    { body: '[[nested]]' },
    { body: '[slot]'.repeat(65) },
    { body: 'x'.repeat(20001) },
    { sections: [] },
    { missing: 'guess' },
    { globalInstructions: 'x'.repeat(1001) },
    { body: '[Field] (How: )' },
  ]) {
    await create({ ...data, ...bad }).expect(400);
  }
  const starters = (
    await http
      .get(path + '/library')
      .set(d.headers)
      .expect(200)
  ).body;
  assert.equal(starters.length, 5);
  await http
    .get(path + '/library')
    .set(p.headers)
    .expect(403);
  const trial = {
    ...data,
    body: '# Progress\n[Sleep] (How: Use bullets.)\n# Optional\n[Allergies]',
    globalInstructions: 'Use short sentences.',
    missing: 'omit',
    session: 'follow-up',
  };
  await http
    .post(path + '/sample')
    .set(p.headers)
    .send(trial)
    .expect(403);
  await http
    .post(path + '/sample')
    .set(d.headers)
    .send({ ...trial, transcript: 'raw' })
    .expect(400);
  const sample = (
    await http
      .post(path + '/sample')
      .set(d.headers)
      .send(trial)
      .expect(200)
  ).body;
  assert.match(sample.content, /Progress\n- .*sleep/i);
  assert.doesNotMatch(sample.content, /Optional|Allergies|How:/);
  assert.equal(sample.missingCount, 1);
  assert.deepEqual((await http.get(path).set(d.headers)).body, []);
  const large = (
    await create({
      ...data,
      title: 'Long',
      body: '[x]'.repeat(64) + 'z'.repeat(19808),
      missing: 'blank',
      globalInstructions: 'Keep it brief.',
    }).expect(201)
  ).body;
  assert.equal(large.globalInstructions, 'Keep it brief.');
  assert.equal(large.missing, 'blank');
  await http
    .delete(path + '/' + large.id)
    .set(d.headers)
    .expect(204);
  const first = (await create(data).expect(201)).body;
  await create({ ...data, title: 'FOLLOW-UP' }).expect(409);
  const url = path + '/' + first.id;
  await http.put(url).set(other.headers).send(data).expect(404);
  await http.delete(url).set(other.headers).expect(404);
  assert.deepEqual((await http.get(path).set(other.headers)).body, []);
  assert.deepEqual((await http.get(path).set(d.headers)).body, [first]);
  const list = async (who: typeof d) =>
    (await http.get('/consultation-room').set(who.headers)).body[0];
  assert.equal((await list(p)).noteTemplates, undefined);
  assert.equal((await list(p)).defaultTemplateId, undefined);
  const preference = path + '/default';
  const choose = (templateId: string, who = d) =>
    http.put(preference).set(who.headers).send({ templateId });
  const preferred = async (who = d) =>
    (await http.get(preference).set(who.headers).expect(200)).body.templateId;
  assert.equal(await preferred(), 'soap-v1');
  await http.get(preference).set(p.headers).expect(403);
  await choose('soap-v1', p).expect(403);
  await choose('unknown').expect(400);
  await choose(first.id, other).expect(404);
  await choose('psychology-v1').expect(204);
  assert.equal((await list(d)).defaultTemplateId, 'psychology-v1');
  await choose(first.id).expect(204);
  assert.equal(await preferred(), first.id);
  assert.equal(await preferred(other), 'soap-v1');
  assert.equal((await list(d)).defaultTemplateId, first.id);
  assert.deepEqual(
    (await list(d)).noteTemplates.map((v: { id: string }) => v.id),
    ['soap-v1', 'general-v1', 'follow-up-v1', 'mental-health-v1', 'psychology-v1', first.id],
  );
  const option = (await list(d)).noteTemplates.at(-1);
  assert.equal(option.outline, 'Next steps\n____\n\nProgress: ____\n- Review');
  assert.doesNotMatch(JSON.stringify(option), /Describe the plan/);
  const draft = (templateId: string) =>
    http
      .post(base + '/note-drafts')
      .set(d.headers)
      .send({ ...arrival, templateId });
  await draft(first.id).expect(409);
  const writes = await Promise.all(
    ['A', 'B'].map((title) =>
      http
        .put(url)
        .set(d.headers)
        .send({ ...data, title }),
    ),
  );
  assert.deepEqual(writes.map((x) => x.status).sort(), [200, 404]);
  const current = writes.find((x) => x.status === 200)!.body;
  assert.equal(current.revision, 2);
  assert.notEqual(first.id, current.id);
  assert.equal(await preferred(), current.id);
  await choose(first.id).expect(404);
  assert.equal((await list(d)).defaultTemplateId, current.id);
  await http.delete(url).set(d.headers).expect(404);
  const notice = { notice: 'room-oak-astra-v1' };
  const scribe = app.get(Scribe);
  scribe.start = async () => {};
  await consent(d, 'request', notice).expect(204);
  await consent(p, 'grant', notice).expect(204);
  await act(d, 'join', { ...arrival, roomNotice: notice.notice }).expect(201);
  const turns = [{ speaker: 'room' as const, voice: '1-S1', text: 'Test speech.' }];
  scribe.read = () => ({ scribeStatus: 'listening', turns, partial: [] });
  const writer = app.get(NoteWriter);
  let calls = 0;
  writer.draft = async (template) => {
    calls++;
    assert.deepEqual(
      template.sections.map((s) => s.key),
      ['slot1', 'slot2'],
    );
    return template.sections.map(({ heading }) => ({ heading, text: 'Test', sources: turns }));
  };
  const manual = (await create({ title: 'Manual', body: '- Checklist' }).expect(201)).body;
  await draft(manual.id).expect(409);
  await http
    .delete(path + '/' + manual.id)
    .set(d.headers)
    .expect(204);
  assert.equal(calls, 0);
  await draft(first.id).expect(409);
  const generated = await draft(current.id).expect(200);
  assert.equal(generated.body.content, 'Next steps\nTest\n\nProgress: Test\n- Review');
  assert.equal(generated.body.sections[0].roomSources[0].voice, '1-S1');
  assert.equal(calls, 1);
  // Delete the definition while the writer is in flight. Its result must be withheld.
  await db.query('UPDATE appointments SET note_requested_at=NULL');
  let removed = false;
  writer.draft = async () => {
    await http
      .delete(path + '/' + current.id)
      .set(d.headers)
      .expect(204);
    removed = true;
    return [{ heading: 'Next steps', text: 'Stale', sources: turns }];
  };
  await draft(current.id).expect(409);
  assert.equal(removed, true);
  await db.query('UPDATE appointments SET note_requested_at=NULL');
  await draft(current.id).expect(409);
  assert.deepEqual((await http.get(path).set(d.headers)).body, []);
  assert.equal((await list(d)).noteTemplates[0].id, 'soap-v1');
  assert.equal(await preferred(), 'soap-v1');
  assert.equal((await list(d)).defaultTemplateId, 'soap-v1');
  await http
    .post(base + '/notes')
    .set(d.headers)
    .send({ notes: 'x'.repeat(20001), expectedRevision: 0 })
    .expect(400);
  await http
    .post(base + '/notes')
    .set(d.headers)
    .send({ notes: 'x'.repeat(20000), expectedRevision: 0 })
    .expect(201);
});

test('[VID-005] local room decline never opens a microphone', async (t) => {
  const { d, p, act, consent } = await fixture(t, 'in_person', true, true);
  const notice = { notice: 'room-local-v1' };
  await consent(d, 'request', notice).expect(204);
  await consent(p, 'decline', notice).expect(204);
  await consent(p, 'grant', notice).expect(409);
  await act(d, 'join').expect(409);
});

test('[VID-004] external drafting checks fresh consent, actor, evidence and withdrawal across replicas', async (t) => {
  const { app, config, db, cleanups, arrival, d, p, other, base, http, act, consent } =
    await fixture(t, 'video', true, true, true, true);
  // This API is the reader. The peer below represents the listener owner.
  let starts = 0;
  app.get(Scribe).start = async () => {
    starts++;
  };
  const notice = { notice: 'oak-astra-v1' };
  const draft = (who: typeof d, extra = {}) =>
    http
      .post(base + '/note-drafts')
      .set(who.headers)
      .send({ ...arrival, templateId: 'soap-v1', ...extra });
  const room = async (who: typeof d) =>
    (await http.get('/consultation-room').set(who.headers).expect(200)).body[0];
  await act(d, 'join').expect(201);
  await db.query("UPDATE appointments SET scribe_local_v1='granted'");
  assert.equal((await room(p)).providerConsent, 'unrequested');
  await consent(d, 'request', notice).expect(204);
  await consent(p, 'grant', { notice: 'local-v1' }).expect(409);
  await draft(d).expect(409);
  await consent(p, 'grant', notice).expect(204);
  const peer = new SpeechLink(config.database, config.jwtSecret, () => {}, 'oak-astra-v1');
  cleanups.push(() => peer.close());
  await peer.open();
  await consent(p, 'grant', notice).expect(204);
  assert.equal(starts, 1);
  const turns = [{ speaker: 'patient' as const, voice: '1-S1', text: 'Fictional symptom' }];
  await peer.send(arrival.arrivalId, {
    transcriptOffset: 4,
    status: 'listening',
    turns,
    partial: { patient: 'unfinished' },
  });
  for (let i = 0; i < 30 && !(await room(d)).turns?.length; i++) await delay(50);
  assert.deepEqual((await room(d)).turns, turns);
  assert.equal((await room(p)).turns, undefined);
  let calls = 0;
  const writer = app.get(NoteWriter);
  writer.draft = async (template, items) => {
    calls++;
    assert.deepEqual(items, turns);
    return [{ heading: template.sections[0].heading, text: 'Reviewed', sources: items }];
  };
  await draft(p).expect(403);
  await draft(other).expect(409);
  await draft(d, { arrivalId: randomUUID() }).expect(409);
  await draft(d, { templateId: 'foreign' }).expect(400);
  await draft(d, { turns }).expect(400);
  assert.equal((await room(d)).transcriptOffset, 4);
  assert.equal((await room(p)).transcriptOffset, undefined);
  const review = {
    start: 4,
    count: 1,
    changes: [{ index: 0, text: 'Corrected symptom', role: 'patient' }],
  };
  await draft(p, { review }).expect(403);
  await draft(other, { review }).expect(409);
  for (const invalid of [
    null,
    [],
    { ...review, count: 241 },
    { ...review, changes: [null] },
    { ...review, changes: [{ index: 0, voice: '1-S2' }] },
    { ...review, changes: [{ index: 0, role: 'other' }] },
    { ...review, changes: [{ index: 0, text: 'x'.repeat(1025) }] },
    { ...review, changes: [{ index: 0, exclude: true }] },
  ])
    await draft(d, { review: invalid }).expect(400);
  await draft(d, { review: { ...review, start: 3 } }).expect(409);
  assert.equal(calls, 0);
  const res = await draft(d)
    .expect('Cache-Control', /no-store/)
    .expect(200);
  assert.equal(res.body.title, 'SOAP');
  assert.deepEqual(res.body.sections[0].sources, turns);
  await draft(d).expect(409);
  assert.equal(calls, 1);
  await db.query('UPDATE appointments SET note_requested_at=NULL');
  writer.draft = async (template, items) => {
    assert.deepEqual(items, [
      {
        ...turns[0],
        originalText: turns[0].text,
        text: 'Corrected symptom',
        reviewedRole: 'patient',
      },
    ]);
    return [{ heading: template.sections[0].heading, text: 'Reviewed', sources: items }];
  };
  const revised = await draft(d, { review }).expect(200);
  assert.equal(revised.body.sections[0].sources[0].originalText, turns[0].text);
  assert.deepEqual((await room(d)).turns, turns);
  await db.query('UPDATE appointments SET note_requested_at=NULL');
  writer.draft = async () => {
    await consent(p, 'withdraw', notice).expect(204);
    return [];
  };
  await draft(d, { review }).expect(409);
  assert.equal((await room(d)).turns, undefined);
  await draft(d).expect(409);
});

test('[VID-003] a peer snapshot requires current consent and caller scope and expires after owner loss', async (t) => {
  const { d, p, act, http, consent, config, cleanups, arrival } = await fixture(
    t,
    'video',
    true,
    true,
    true,
  );
  const room = async (who: typeof p) =>
    (await http.get('/consultation-room').set(who.headers).expect(200)).body[0];
  const revoked: string[] = [];
  const peer = new SpeechLink(config.database, config.jwtSecret, (id) => revoked.push(id));
  const outsider = new SpeechLink(config.database, randomUUID(), () =>
    assert.fail('Unauthenticated revoke'),
  );
  cleanups.push(
    () => peer.close(),
    () => outsider.close(),
  );
  await Promise.all([peer.open(), outsider.open()]);
  const state = {
    status: 'listening' as const,
    partial: { patient: 'synthetic partial' },
    turns: Array.from({ length: 60 }, (_, i) => ({
      speaker: 'practitioner' as const,
      text: i + ' ' + 'sample '.repeat(60),
    })),
  };
  const local = { notice: 'local-v1' };
  await act(d, 'join').expect(201);
  await consent(d, 'request', local).expect(204);
  const id = arrival.arrivalId;
  await peer.send(id, state);
  assert.equal((await room(d)).turns, undefined);
  await consent(p, 'grant', local).expect(204);
  await delay(750);
  await peer.send(id, state);
  for (let i = 0; i < 30 && !(await room(d)).turns?.length; i++) await delay(50);
  assert.deepEqual((await room(d)).turns, state.turns);
  assert.equal((await room(p)).turns, undefined);
  assert.equal(outsider.read(id), undefined);
  await delay(4100);
  assert.equal((await room(d)).scribeStatus, 'unavailable');
  await peer.send(id, state);
  await consent(p, 'withdraw', local).expect(204);
  for (let i = 0; i < 30 && !revoked.length; i++) await delay(50);
  assert.deepEqual(revoked, [id]);
  await peer.send(id, state);
  assert.equal((await room(d)).turns, undefined);
});

test('[VID-003] demo and external decisions never authorize local speech', async (t) => {
  const { consent, db, d, p, other, http, act } = await fixture(t, 'video', true, true);
  const local = { notice: 'local-v1' };
  await db.query("UPDATE appointments SET scribe_demo_v1='granted'");
  const room = async (who: typeof p) =>
    (
      await http
        .get('/consultation-room')
        .set(who.headers)
        .expect('Cache-Control', /no-store/)
        .expect(200)
    ).body[0];
  await consent(d, 'request', local).expect(409);
  await act(d, 'join').expect(201);
  assert.equal((await room(d)).localConsent, 'unrequested');
  await consent(other, 'request', local).expect(404);
  await consent(d, 'request', local).expect(204);
  await consent(p, 'grant').expect(409);
  await consent(p, 'grant', { notice: 'oak-astra-v1' }).expect(409);
  await consent(d, 'grant', local).expect(403);
  await consent(p, 'grant', local).expect(204);
  const response = await room(p);
  assert.equal(response.localConsent, 'granted');
  assert.ok(
    !('turns' in response) && !('partial' in response) && !('scribeConsent' in response),
  );
  await consent(p, 'withdraw', local).expect(204);
  await consent(p, 'grant', local).expect(409);
  assert.equal((await room(d)).scribeStatus, undefined);
  await act(p, 'join').expect(201);
  await act(d, 'end').expect(204);
  assert.equal((await room(d)).localConsent, undefined);
});

test('[VID-002] only the assigned clinician asks and only the patient decides for this arrival', async (t) => {
  const { consent, state, db, d, p, other, http, base, act } = await fixture(t);
  assert.equal(await state(d), 'unrequested');
  await consent(p, 'grant').expect(409);
  await consent(p, 'request').expect(403);
  await consent(other, 'request').expect(404);
  await consent(d, 'request', { arrivalId: randomUUID() }).expect(409);
  await consent(d, 'request', { notice: 'other' }).expect(400);
  await consent(d, 'request', { audio: 'not allowed' }).expect(400);
  await http
    .post(base + '/scribe-consent')
    .set(d.headers)
    .set('x-clinic', 'south')
    .expect(403);
  await http
    .post(base + '/scribe-consent')
    .set(d.headers)
    .set('x-careflow-portal', 'patient')
    .expect(401);
  await consent(d, 'request').expect(204);
  assert.equal(await state(p), 'requested');
  await consent(d, 'grant').expect(403);
  await consent(p, 'withdraw').expect(409);
  await consent(p, 'grant', { arrivalId: randomUUID() }).expect(409);
  await Promise.all([consent(p, 'grant').expect(204), consent(p, 'grant').expect(204)]);
  assert.equal(await state(d), 'granted');
  await consent(d, 'withdraw').expect(403);
  await consent(p, 'withdraw').expect(204);
  await consent(p, 'grant').expect(409);
  await consent(d, 'request').expect(409);
  assert.equal(await state(d), 'withdrawn');
  assert.deepEqual(
    await db.query(
      "SELECT action, actor_id FROM audit WHERE action LIKE 'scribe.%' ORDER BY seq",
    ),
    [
      { action: 'scribe.demo-v1.requested', actor_id: d.id },
      { action: 'scribe.demo-v1.granted', actor_id: p.id },
      { action: 'scribe.demo-v1.withdrawn', actor_id: p.id },
    ],
  );
  assert.deepEqual(await db.query('SELECT video_id,status FROM appointments'), [
    { video_id: null, status: 'in_progress' },
  ]);
  assert.equal((await db.query('SELECT * FROM invoices')).length, 0);
  await act(d, 'join').expect(201);
  await act(p, 'join').expect(201);
  await act(d, 'end').expect(204);
  assert.equal(await state(p), undefined);
  await consent(p, 'withdraw').expect(409);
});

test('[VID-002] decline is final and audit failure rolls back the decision', async (t) => {
  const { consent, state, d, p, db } = await fixture(t);
  await consent(d, 'request').expect(204);
  await db.query(
    "ALTER TABLE audit ADD CONSTRAINT reject_choice CHECK (action <> 'scribe.demo-v1.granted')",
  );
  await consent(p, 'grant').expect(500);
  assert.equal(await state(p), 'requested');
  await consent(p, 'decline').expect(204);
  assert.equal(await state(d), 'declined');
  await consent(d, 'request').expect(409);
  await consent(p, 'grant').expect(409);
});

test('[VID-002] concurrent opposing choices cannot both win', async (t) => {
  const { consent, state, d, p, db } = await fixture(t);
  await consent(d, 'request').expect(204);
  const responses = await Promise.all([consent(p, 'grant'), consent(p, 'decline')]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [204, 409]);
  assert.equal(await state(d), responses[0].status === 204 ? 'granted' : 'declined');
  assert.equal((await db.query("SELECT 1 FROM audit WHERE action LIKE 'scribe.%'")).length, 2);
});

test('[VID-002] Preview can rehearse consent without enabling media', async (t) => {
  const { consent, state, d, p, http } = await fixture(t, 'video', false);
  await consent(d, 'request').expect(204);
  await consent(p, 'grant').expect(204);
  assert.equal(await state(d), 'granted');
  assert.equal(
    (await http.get('/consultation-room').set(p.headers).expect(200)).body[0].video,
    undefined,
  );
  await consent(p, 'withdraw').expect(204);
});

test('[VID-002] phone consultations are outside the video consent rehearsal', async (t) => {
  const { consent, state, d, p } = await fixture(t, 'phone');
  assert.equal(await state(p), undefined);
  await consent(d, 'request').expect(409);
});

test('[VID-001] admission follows the active visit, current arrival and portal. End fences all new grants', async (t) => {
  const { act, db, p, d, other, rooms, app, http, base } = await fixture(t);
  await act(p, 'join').expect(409);
  await act(other, 'join').expect(404);
  await act(d, 'join', { arrivalId: randomUUID() }).expect(409);
  await http
    .post(base + '/video/join')
    .set(d.headers)
    .set('x-clinic', 'south')
    .expect(403);
  await http
    .post(base + '/video/join')
    .set(d.headers)
    .set('x-careflow-portal', 'patient')
    .expect(401);
  rooms.createRoom = async () => {
    throw Error('Provider details must stay private');
  };
  const failed = await act(d, 'join').expect(503);
  assert(!failed.text.includes('Provider details'));
  await act(p, 'join').expect(409);
  await act(d, 'renew').expect(409);
  const opened: string[] = [];
  rooms.createRoom = async (room) => {
    opened.push(room);
  };
  await Promise.all([act(d, 'join').expect(201), act(d, 'join').expect(201)]);
  assert.equal(new Set(opened).size, 1);
  await act(p, 'join').expect(201);
  await act(p, 'end').expect(403);
  await db.query(
    "UPDATE sessions SET issued_at=now()-interval '89 minutes', expires_at=now()+interval '30 seconds' WHERE member_id=$1",
    [p.id],
  );
  const renewed = await act(p, 'renew').expect(204);
  assert.match(renewed.headers['set-cookie'][0], /sid-patient=.*HttpOnly.*SameSite=Strict/);
  const [session] = await db.query(
    "SELECT expires_at=issued_at+interval '90 minutes' AS capped FROM sessions WHERE member_id=$1",
    [p.id],
  );
  assert(session.capped);
  await http.delete('/auth/session').set(p.headers).expect(204);
  await act(p, 'renew').expect(401);
  rooms.closeRoom = async () => {
    throw Error('Offline');
  };
  await act(d, 'end').expect(503);
  await act(d, 'join').expect(409);
  await act(d, 'renew').expect(409);
  let closed = '';
  rooms.closeRoom = async (room) => {
    closed = room;
  };
  await app.get(VideoVisits).sweep();
  assert.equal(closed, opened[0]);
  assert.equal((await db.query("SELECT * FROM audit WHERE action='video.open'")).length, 1);
  assert.equal((await db.query('SELECT * FROM invoices')).length, 0);
  assert.equal((await db.query('SELECT status FROM appointments'))[0].status, 'in_progress');
});
test('[VID-001] a phone consultation never opens a media room', async (t) => {
  const { act, d } = await fixture(t, 'phone');
  await act(d, 'join').expect(409);
});
test('[VID-001] ending video during a slow create compensates the late room and withholds credentials', async (t) => {
  const { act, d, rooms } = await fixture(t);
  let created!: () => void, resume!: () => void;
  const started = new Promise<void>((resolve) => {
    created = resolve;
  });
  const paused = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const closed: string[] = [];
  rooms.createRoom = async () => {
    created();
    await paused;
  };
  rooms.closeRoom = async (room) => {
    closed.push(room);
  };
  const join = act(d, 'join')
    .expect(409)
    .then((r) => r);
  await started;
  try {
    await act(d, 'end').expect(204);
  } finally {
    resume();
  }
  await join;
  assert.equal(closed.length, 2);
  assert.equal(closed[0], closed[1]);
});

test('[VID-001] a lost create response after end leaves a failed compensating close retryable', async (t) => {
  const { app, act, db, rooms, d, p } = await fixture(t);
  await act(d, 'join').expect(201);
  const closes: string[] = [];
  rooms.closeRoom = async (room) => {
    closes.push(room);
    if (closes.length === 2) throw Error('Provider offline during cleanup');
  };
  let endDuringCreate = false;
  rooms.createRoom = async () => {
    if (endDuringCreate) {
      await act(d, 'end').expect(204);
      // The provider recreates the room after the original close, then loses the reply.
    }
    throw Error('Lost response');
  };
  await act(d, 'join').expect(503);
  assert.equal(closes.length, 0, 'a failed reconnect must not close an active call');
  await act(p, 'join').expect(201);
  endDuringCreate = true;
  await act(d, 'join').expect(503);
  assert.equal(closes.length, 2);
  await act(p, 'join').expect(409);
  assert.equal(
    (await db.query('SELECT video_closed_at FROM appointments'))[0].video_closed_at,
    null,
  );
  await app.get(VideoVisits).sweep();
  assert.equal(closes.length, 3);
  assert.equal(new Set(closes).size, 1);
  assert.ok((await db.query('SELECT video_closed_at FROM appointments'))[0].video_closed_at);
});

test('[VID-001] completion and the media time limit both retire rooms without a browser callback', async (t) => {
  for (const completion of [false, true]) {
    const { app, db, act, p, d, rooms, http, base, consent, state } = await fixture(t);
    await consent(d, 'request').expect(204);
    let closed = false;
    rooms.closeRoom = async () => {
      closed = true;
    };
    await act(d, 'join').expect(201);
    if (completion) {
      await http
        .post(base + '/notes')
        .set(d.headers)
        .send({ notes: 'Synthetic note' })
        .expect(201);
      await http
        .post(base + '/complete')
        .set(d.headers)
        .expect(201);
    } else {
      await db.query("UPDATE appointments SET video_started_at=now()-interval '61 minutes'");
    }
    await act(p, 'join').expect(409);
    await act(d, 'renew').expect(409);
    await consent(p, 'grant').expect(409);
    assert.equal(await state(d), undefined);
    await app.get(VideoVisits).sweep();
    assert(closed);
    assert.equal((await db.query('SELECT * FROM invoices')).length, completion ? 1 : 0);
  }
});
