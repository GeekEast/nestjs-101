import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { processFiles } from '@careflow/api';
import { fileLab } from './file-lab';
import { clinic } from './clinic';
test('[DOC-001] only the completed visit pair can share an immutable scanned file and revoke it', async (t) => {
  const {
    http,
    db,
    patient,
    doctor,
    staff,
    upload,
    list,
    read,
    decide,
    bytes,
    stored,
    root,
    ...lab
  } = await fileLab(t);
  const stranger = await lab.otherPatient(),
    peer = await staff('second'),
    south = await lab.otherPatient('south');
  const id = randomUUID();
  await upload(stranger, id).expect(404);
  await upload(doctor, id, bytes, 'example.pdf', randomUUID()).expect(404);
  await upload(patient, id).expect(204);
  await upload(patient, id).expect(409);
  assert.equal((await list(doctor))[0].state, 'quarantined');
  await read(doctor, id).expect(409);
  await decide(doctor, id, 'share', 1).expect(409);
  await processFiles(db, async (b) => {
    assert.deepEqual(b, bytes);
    return 'clean';
  });
  await read(patient, id).expect(409);
  await decide(doctor, id, 'share', 2).expect(409);
  const review = await read(doctor, id).expect(200);
  assert.deepEqual(review.body, bytes);
  assert.match(review.headers['content-disposition'], /attachment;.*report\.pdf/);
  assert.match(review.headers['cache-control'], /no-store/);
  await decide(patient, id, 'share', 2).expect(403);
  await decide(doctor, id, 'share', 1).expect(409);
  await decide(doctor, id, 'share', 2).expect(204);
  assert.deepEqual((await read(patient, id).expect(200)).body, bytes);
  for (const person of [stranger, peer, south]) {
    await read(person, id).expect(404);
    await decide(person, id, 'withdraw', 3).expect(404);
    assert.deepEqual(await list(person), []);
  }
  for (const handle of ['desk', 'admin'] as const) {
    const header = { 'x-careflow-portal': 'support' };
    const session = await http
      .post('/auth/session')
      .set(header)
      .send({ handle, password: lab.config.passwords[handle] })
      .expect(201);
    const cred = { ...header, Cookie: session.headers['set-cookie'][0].split(';')[0] };
    await http.get(root).set(cred).expect(403);
    await http
      .post(root + '/' + lab.visit.id + '/' + randomUUID())
      .set(cred)
      .attach('file', bytes, 'staff.pdf')
      .expect(403);
    await http
      .get(root + '/' + id)
      .set(cred)
      .expect(403);
    await http
      .post(root + '/' + id)
      .set(cred)
      .send({ action: 'share', revision: 3 })
      .expect(403);
  }
  await decide(patient, id, 'withdraw', 3).expect(204);
  for (const who of [patient, doctor]) await read(who, id).expect(409);
  assert.deepEqual(await stored(id), { state: 'withdrawn', removed: true });
  const log = await db.query('SELECT action,reason FROM audit WHERE target=$1 ORDER BY seq', [
    id,
  ]);
  assert.deepEqual(
    log.map((r: { action: string }) => r.action),
    [
      'file.uploaded',
      'file.clean',
      'file.downloaded',
      'file.shared',
      'file.downloaded',
      'file.withdrawn',
    ],
  );
  assert(!JSON.stringify(log).includes('example.pdf'));
  await db.undoLastMigration(); // File maintenance functions.
  await assert.rejects(db.undoLastMigration(), /Keep document history/);
  await db.runMigrations();
  const fromDoctor = randomUUID();
  await upload(doctor, fromDoctor).expect(204);
  assert(!(await list(patient)).some((x: { id: string }) => x.id === fromDoctor));
  await processFiles(db, async () => 'clean');
  await read(doctor, fromDoctor).expect(200);
  await decide(doctor, fromDoctor, 'share', 2).expect(204);
  await read(patient, fromDoctor).expect(200);
  await decide(doctor, fromDoctor, 'withdraw', 3).expect(204);
  await read(patient, fromDoctor).expect(409);
  await db.query("UPDATE members SET access_state='suspended' WHERE id=$1", [doctor.id]);
  const denial = await read(doctor, fromDoctor);
  assert(
    [401, 403].includes(denial.status),
    'stale clinician credentials must fail before file lookup',
  );
});

test('[DOC-001] reject malformed content, close on scanner failure and fence late replies', async (t) => {
  const { db, http, patient, doctor, upload, list, read, decide, stored, bytes, root, visit } =
    await fileLab(t);
  const id = randomUUID();
  await upload(patient, id, bytes, 'wrong.jpg').expect(400);
  await upload(patient, id, Buffer.from('plain text')).expect(400);
  await upload(patient, id, Buffer.alloc(786434)).expect(413);
  await http
    .post(root + '/' + visit.id + '/' + id)
    .set(patient.headers)
    .expect(400);
  assert.deepEqual(await list(doctor), []);
  await upload(patient, id).expect(204);
  let scans = 0;
  await processFiles(db, async () => {
    await processFiles(db, async () => {
      scans++;
      return 'clean';
    });
    await decide(patient, id, 'withdraw', 1).expect(204);
    return 'clean';
  });
  assert.equal(scans, 0);
  assert.deepEqual(await stored(id), { state: 'withdrawn', removed: true });
  const malformed = randomUUID();
  await upload(
    patient,
    malformed,
    Buffer.from('%PDF-1.7\nnot a document\nstartxref\n1\n%%EOF'),
  ).expect(204);
  await processFiles(db, async () => 'clean');
  assert.deepEqual(await stored(malformed), { state: 'rejected', removed: true });
  const retry = randomUUID();
  await upload(patient, retry).expect(204);
  for (let n = 1; n <= 3; n++) {
    await db.query('UPDATE clinical_files SET retry_at=now() WHERE id=$1', [retry]);
    await processFiles(db, async () => {
      throw Error('offline');
    });
    assert.equal((await stored(retry)).removed, n === 3);
    await read(doctor, retry).expect(409);
  }
  const blocked = randomUUID();
  await upload(doctor, blocked).expect(204);
  await processFiles(db, async () => 'blocked');
  assert.deepEqual(await stored(blocked), { state: 'rejected', removed: true });
  assert(!(await list(patient)).some((x: { id: string }) => x.id === blocked));
  const rejected = randomUUID();
  await upload(patient, rejected).expect(204);
  await processFiles(db, async () => 'clean');
  await decide(doctor, rejected, 'reject', 2).expect(204);
  assert.deepEqual(await stored(rejected), { state: 'rejected', removed: true });
  const expired = randomUUID();
  await upload(patient, expired).expect(204);
  await processFiles(db, async () => 'clean');
  await read(doctor, expired).expect(200);
  await decide(doctor, expired, 'share', 2).expect(204);
  await db.query('UPDATE clinical_files SET expires=now() WHERE id=$1', [expired]);
  await read(patient, expired).expect(409);
  assert.equal((await list(patient))[0].state, 'expired');
  await processFiles(db, async () => 'clean');
  assert.deepEqual(await stored(expired), { state: 'expired', removed: true });
});
test('[DOC-001] require completion, serialize the upload limit and ignore a superseded scan', async (t) => {
  const { db, http, patient, doctor, upload, list, stored, bytes, slot } = await fileLab(t);
  const slotId = await slot(doctor, '2099-02-03T00:00:00Z');
  const booked = await http
    .post('/appointments')
    .set(patient.headers)
    .send({ slotId, patientId: patient.id })
    .expect(201);
  await upload(patient, randomUUID(), bytes, 'early.pdf', booked.body.id).expect(404);
  const id = randomUUID();
  await upload(doctor, id).expect(204);
  await processFiles(db, async () => {
    // Simulate a lost activity heartbeat and a new claim while the first reply is in flight.
    await db.query('UPDATE clinical_files SET retry_at=now() WHERE id=$1', [id]);
    await processFiles(db, async () => 'blocked');
    return 'clean';
  });
  assert.deepEqual(await stored(id), { state: 'rejected', removed: true });
  for (let i = 0; i < 8; i++) await upload(patient).expect(204);
  const final = await Promise.all([upload(patient), upload(doctor)]);
  assert.deepEqual(final.map((r) => r.status).sort(), [204, 409]);
  assert.equal((await list(doctor)).length, 10);
  await db.query("UPDATE clinical_files SET submitted=now()-interval '25 hours' WHERE id=$1", [
    id,
  ]);
  await upload(patient).expect(204);
});

test('[DOC-001] files are disabled without explicit local enrollment', async (t) => {
  const c = await clinic(t, 'care');
  const p = await c.patient();
  await c.http.get('/clinical-files').set(p.headers).expect(404);
});

test('[DOC-001] the file role can only claim and finish a fenced attempt via the two routines', async (t) => {
  const { db, patient, upload, stored } = await fileLab(t);
  const id = randomUUID();
  await upload(patient, id).expect(204);
  const role = 'lab_files_' + randomUUID().replaceAll('-', '');
  const runner = db.createQueryRunner();
  await runner.connect();
  await runner.startTransaction();
  try {
    await runner.query('CREATE ROLE ' + role + ' NOLOGIN');
    const [before] = await runner.query(
      "SELECT has_function_privilege($1,'claim_visit_file()','EXECUTE') as claim, has_function_privilege($1,'complete_visit_file(uuid,integer,text)','EXECUTE') as finish",
      [role],
    );
    assert.deepEqual(before, { claim: false, finish: false });
    await runner.query(
      'GRANT EXECUTE ON FUNCTION public.claim_visit_file(), public.complete_visit_file(uuid, int, text) TO ' +
        role,
    );
    await runner.query('SET LOCAL ROLE ' + role);
    const [rights] = await runner.query(
      "SELECT has_table_privilege('clinical_files','SELECT') as files,has_table_privilege('audit','INSERT') as audit,has_table_privilege('members','SELECT') as members",
    );
    assert.deepEqual(rights, { files: false, audit: false, members: false });
    const [job] = await runner.query('SELECT id,attempts FROM public.claim_visit_file()');
    assert.equal(job.id, id);
    assert.deepEqual(await runner.query('SELECT id FROM public.claim_visit_file()'), []);
    await runner.query("SELECT public.complete_visit_file($1,$2,'shared')", [id, job.attempts]);
    await runner.query("SELECT public.complete_visit_file($1,$2,'clean')", [id, job.attempts]);
    await runner.query("SELECT public.complete_visit_file($1,$2,'blocked')", [
      id,
      job.attempts,
    ]);
    await runner.query('RESET ROLE');
    const [after] = await runner.query('SELECT state FROM clinical_files WHERE id=$1', [id]);
    assert.equal(after.state, 'review');
  } finally {
    await runner.rollbackTransaction();
    await runner.release();
  }
  assert.equal((await stored(id)).state, 'quarantined');
});
