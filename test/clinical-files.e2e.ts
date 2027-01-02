import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { runFileWorker, runNotifications, scanFile } from '@careflow/api';
import { fileLab } from './file-lab';

// Three-pixel browser canvas fixtures. No clinical documents or external upload service.
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAYAAABWKLW/AAAADklEQVR4AWJiQAK4OQAAAAD//3HbuhMAAAAGSURBVAMAAMMAB7vv1tQAAAAASUVORK5CYII=';
const jpg =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAADAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJVAA//Z';

test(
  '[DOC-001] real ClamAV verdicts and Temporal restart with quarantined uploads',
  { timeout: 120000 },
  async (t) => {
    const { doctor, patient, db, cleanups, upload, stored, read, decide, bytes } =
      await fileLab(t);
    // Standard, non-executable antivirus self-test. Only sent to the loopback scanner.
    const marker = Buffer.from(
      'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
    );
    assert.equal(await scanFile(marker), 'blocked');
    const jobs = [
      { data: bytes, name: 'demo.pdf', owner: patient },
      { data: Buffer.from(png, 'base64'), name: 'demo.png', owner: doctor },
      { data: Buffer.from(jpg, 'base64'), name: 'demo.jpg', owner: patient },
    ].map((x) => ({ ...x, id: randomUUID() }));
    for (const j of jobs) {
      await upload(j.owner, j.id, j.data, j.name).expect(204);
      assert.equal((await stored(j.id)).state, 'quarantined');
      await read(doctor, j.id).expect(409);
    }
    const bad = randomUUID();
    await upload(patient, bad, Buffer.from('%PDF-1.7\ninvalid\nstartxref\n1\n%%EOF')).expect(
      204,
    );
    const queue = 'files-' + randomUUID();
    const start = () => {
      const stop = new AbortController();
      const task = runFileWorker(db, stop.signal, queue);
      return async () => {
        stop.abort();
        await task;
      };
    };
    // Ordinary API pollers cannot consume file activities, even with a scanner nearby.
    const ordinary = new AbortController();
    const running = runNotifications(db, ordinary.signal, queue);
    cleanups.push(async () => {
      ordinary.abort();
      await running;
    });
    let close = start();
    cleanups.push(() => close());
    for (const j of jobs) {
      for (let i = 0; i < 80 && (await stored(j.id)).state === 'quarantined'; i++)
        await delay(400);
      assert.equal((await stored(j.id)).state, 'review', j.name);
      assert.deepEqual((await read(doctor, j.id).expect(200)).body, j.data);
      await decide(doctor, j.id, 'share', 2).expect(204);
      assert.deepEqual((await read(patient, j.id).expect(200)).body, j.data);
      await decide(j.owner, j.id, 'withdraw', 3).expect(204);
      await read(patient, j.id).expect(409);
      if (j === jobs[0]) {
        await close();
        await delay(6200);
        assert.equal((await stored(jobs[1].id)).state, 'quarantined');
        close = start();
      }
    }
    for (let i = 0; i < 60 && (await stored(bad)).state === 'quarantined'; i++)
      await delay(400);
    assert.deepEqual(await stored(bad), { state: 'rejected', removed: true });
  },
);
