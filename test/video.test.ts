import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import request from 'supertest';
import { VideoConferencePort, VideoVisits } from '@careflow/api';
import { api, isolatedDatabase } from './support';

async function fixture(t: TestContext, mode = 'video') {
  const { config, db, cleanups } = await isolatedDatabase(t, 'care');
  const app = await api({
    ...config,
    sampleSchedule: true,
    video: {
      apiUrl: 'http://127.0.0.1:7880',
      wsUrl: 'ws://127.0.0.1:7880',
      key: 'test',
      secret: randomUUID(),
    },
  });
  cleanups.push(() => app.close());
  const rooms = app.get(VideoConferencePort);
  rooms.createRoom = async () => {};
  rooms.closeRoom = async () => {};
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
  await act(d, 'join').expect(409);
  await http
    .post(base + '/start')
    .set(d.headers)
    .query(arrival)
    .expect(201);
  return { app, db, d, p, other, act, rooms, http, base };
}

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
    const { app, db, act, p, d, rooms, http, base } = await fixture(t);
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
    await app.get(VideoVisits).sweep();
    assert(closed);
    assert.equal((await db.query('SELECT * FROM invoices')).length, completion ? 1 : 0);
  }
});
