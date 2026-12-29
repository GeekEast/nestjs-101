import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { DataSource } from 'typeorm';
import { settings } from '../src/settings';
import { databaseOptions } from '../src/db/schema';
import { CheckoutService, SandboxGateway } from '../src/care/checkout';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';
import { devTransport, ensureReconciliation } from '../src/notifications/worker';
import { envelope, privateMailpit } from '../src/notifications/mailpit';

// Reuse the actual invoice transaction. Only the hosted provider response is synthetic.
async function billing(dir: string, port: string, before: boolean) {
  const url =
    'postgres://postgres:' +
    readFileSync(dir + '/lab-pass', 'utf8') +
    '@127.0.0.1:' +
    port +
    '/postgres';
  const db = await new DataSource(databaseOptions(url)).initialize();
  if (before) {
    await db.runMigrations();
    const patient = randomUUID(),
      doctor = randomUUID(),
      slot = randomUUID(),
      visit = randomUUID();
    await db.query(
      `INSERT INTO members (id,clinic,handle,name,role,password) VALUES
  ($1,'north','testpatient','Synthetic Patient','patient','disabled'),
  ($2,'north','testdoctor','Synthetic Doctor','practitioner','disabled')`,
      [patient, doctor],
    );
    await db.query(
      `INSERT INTO slots(id,clinic,"doctorId","startsAt") VALUES ($1,'north',$2,'2099-01-01T10:00:00Z')`,
      [slot, doctor],
    );
    await db.query(
      `INSERT INTO appointments(id,clinic,"patientId","doctorId","slotId","startsAt",version,status)
    VALUES($1,'north',$2,$3,$4,'2099-01-01T10:00:00Z',1,'completed')`,
      [visit, patient, doctor, slot],
    );
    await db.query(
      `INSERT INTO invoices(appointment_id,clinic,cents,stripe_attempt,stripe_session)
    VALUES($1,'north',8000,$2,'cs_test_existing')`,
      [visit, randomUUID()],
    );
  } else {
    // Make the existing lease due without shortening it in application code.
    await db.query("UPDATE invoices SET stripe_check_after=now() WHERE status='pending'");
  }
  let reads = 0;
  class Fixture extends SandboxGateway {
    override get polling() {
      return true;
    }
    override async checkout(row: Parameters<SandboxGateway['checkout']>[0]) {
      assert.equal(row.session, 'cs_test_existing');
      reads++;
      if (before) throw Error('Synthetic timeout before replacement');
      return {
        object: 'checkout.session',
        id: row.session,
        client_reference_id: row.attempt,
        amount_total: 8000,
        mode: 'payment',
        currency: 'aud',
        livemode: false,
        status: 'complete',
        payment_status: 'paid',
        payment_intent: 'pi_synthetic',
      } as Awaited<ReturnType<SandboxGateway['checkout']>>;
    }
  }
  const svc = new CheckoutService(db, new Fixture(settings('postgres', { DATABASE_URL: url })));
  return {
    db,
    reconcile: async () => svc.reconcileDue(),
    verify: async () => {
      await svc.reconcileDue();
      const [row] = await db.query('SELECT status, stripe_check_after FROM invoices');
      assert.equal(row.status, before ? 'pending' : 'paid');
      assert.equal(Boolean(row.stripe_check_after), before);
      assert.equal(reads, 1);
      assert.equal(
        (await db.query("SELECT action FROM audit WHERE action='payment.stripe_sandbox'"))
          .length,
        before ? 0 : 1,
      );
    },
  };
}

// Used only by the isolated kind exercise. Never read an ambient endpoint.
async function main() {
  const [dir, grpc, mail, ui, inbox, pgPort, phase] = process.argv.slice(2);
  assert(dir && (phase === 'before' || phase === 'after'));
  const { options, sink } = devTransport(dir, '127.0.0.1', Number(grpc), Number(mail));
  const untrusted = privateMailpit({
    hostname: '127.0.0.1',
    servername: 'careflow-temporal',
    port: Number(mail),
    ca: options.tls.serverRootCACertificate,
  });
  await assert.rejects(untrusted.found(randomUUID()));
  assert.equal(
    (await fetch('http://127.0.0.1:' + inbox + '/api/v1/send', { method: 'POST' })).status,
    403,
  );
  assert.equal((await fetch('http://127.0.0.1:' + ui + '/')).status, 200);
  const tag = randomUUID();
  await sink.send(envelope(tag, randomUUID(), 'booked', new Date()));
  assert(await sink.found(tag));
  const test = await billing(dir, pgPort, phase === 'before');
  const native = await NativeConnection.connect(options);
  const connection = await Connection.connect(options);
  const client = new Client({ connection });
  try {
    const queue = 'careflow-dev';
    const instance = await ensureReconciliation(client, queue);
    const first = await instance.describe();
    const checks = await Promise.all([
      ensureReconciliation(client, queue),
      ensureReconciliation(client, queue),
    ]);
    for (const check of checks) assert.equal((await check.describe()).runId, first.runId);
    const previous = (await instance.fetchHistory()).events?.length ?? 0;
    if (phase === 'after') assert(previous > 4, 'expected durable history');
    let calls = 0;
    const worker = await Worker.create({
      connection: native,
      taskQueue: queue,
      workflowsPath: require.resolve('../src/notifications/workflow'),
      activities: {
        reconcile: async () => {
          await test.reconcile();
          calls++;
        },
      },
    });
    await worker.runUntil(async () => {
      for (let i = 0; i < 100 && !calls; i++) await wait(250);
      assert(calls > 0);
    });
    assert((await instance.fetchHistory()).events!.length > previous);
    await test.verify();
    console.log('Workflow run ' + first.runId);
  } finally {
    await test.db.destroy();
    await connection.close();
    await native.close();
  }
}
void main().catch((e) => {
  console.error(
    'Isolated transport check failed',
    e.name,
    e.code ?? 'unexpected result',
    e.stack?.match(/workflows.smoke.js:\d+/)?.[0],
  );
  process.exit(1);
});
