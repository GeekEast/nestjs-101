import { expireRequests } from '../waitlist/store';
import { prepareRecalls, currentRecall } from './recall';
import { randomUUID } from 'node:crypto';
import type { DataSource, EntityManager } from 'typeorm';
import { due, type Plan, type Change, type Notice } from './timing';
import { mailpit, envelope } from './mailpit';

type VisitPlan = Plan & { patient: string };
async function authoritative(tx: EntityManager, change: Change): Promise<VisitPlan | null> {
  const [row] = await tx.query(
    `SELECT a."patientId" AS patient, a."startsAt", f.payload->>'kind' AS kind, f.payload->>'at' AS changed
 FROM appointments a JOIN facts f ON f.clinic=a.clinic AND f.appointment_id=a.id AND f.version=a.version
 WHERE a.clinic=$1 AND a.id=$2 AND a.version=$3 AND a.status IN ('scheduled','cancelled')
 FOR SHARE OF a`,
    [change.clinic, change.appointmentId, change.version],
  );
  return row
    ? {
        kind: row.kind,
        patient: row.patient,
        startsAt: +row.startsAt,
        changedAt: Date.parse(row.changed),
      }
    : null;
}

export function activities(db: DataSource, sink = mailpit) {
  return {
    // PostgreSQL owns deadlines and access. The timer carries no identifiers.
    async checkClinicalWork() {
      await db.query(`INSERT INTO care_alerts(clinic,item,revision,kind)
      SELECT r.clinic,r.id,r.revision,r.signal FROM care_signal r WHERE r.signal IS NOT NULL
      AND NOT EXISTS(SELECT FROM care_alerts a WHERE a.item=r.id AND a.revision=r.revision AND a.kind=r.signal)
      ORDER BY r.deadline,r.id LIMIT 200 ON CONFLICT DO NOTHING`);
      await expireRequests(db);
    },
    async recalls() {
      return prepareRecalls(db);
    },
    async plan(change: Change): Promise<Plan | null> {
      const row = await authoritative(db.manager, change);
      return row && { kind: row.kind, startsAt: row.startsAt, changedAt: row.changedAt };
    },
    async notify(change: Change, kind: Notice): Promise<string | null> {
      return db.transaction(async (tx) => {
        const row = await authoritative(tx, change);
        if (!row || !due(row, kind, Date.now())) return null;
        const { clinic, appointmentId, version } = change;
        const [pref] = await tx.query(
          'SELECT reminders,email FROM notification_preferences WHERE clinic=$1 AND patient_id=$2 FOR SHARE',
          [clinic, row.patient],
        );
        if ((kind === 'day' || kind === 'soon') && pref?.reminders === false) return null;
        const args = [appointmentId, version, kind];
        await tx.query(
          `INSERT INTO notifications(appointment_id,version,kind,id,clinic,patient_id,starts_at,email)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (appointment_id,version,kind) DO NOTHING`,
          [
            ...args,
            randomUUID(),
            clinic,
            row.patient,
            new Date(row.startsAt),
            pref?.email === false ? 'off' : 'pending',
          ],
        );
        const [pending] = await tx.query(
          `SELECT id FROM notifications WHERE appointment_id=$1 AND version=$2 AND kind=$3 AND email IN ('pending','sending')`,
          args,
        );
        return pending?.id ?? null;
      });
    },
    // Reserve once before the external call. A lost acknowledgement is resolved by the
    // capture tag. Never assume an empty or expired Mailpit search is proof of non-send.
    async capture(id: string): Promise<void> {
      const found = await sink.found(id);
      const message = await db.transaction(async (tx) => {
        const [n] = await tx.query(
          `SELECT * FROM notifications WHERE id=$1 AND email IN ('pending','sending') FOR UPDATE`,
          [id],
        );
        if (!n) return;
        if (n.email === 'sending') {
          await tx.query('UPDATE notifications SET email=$2 WHERE id=$1', [
            id,
            found ? 'captured' : 'uncertain',
          ]);
          return;
        }
        const row =
          n.kind === 'recall'
            ? null
            : await authoritative(tx, {
                clinic: n.clinic,
                appointmentId: n.appointment_id,
                version: n.version,
              });
        const [pref] = await tx.query(
          'SELECT reminders,email FROM notification_preferences WHERE clinic=$1 AND patient_id=$2 FOR SHARE',
          [n.clinic, n.patient_id],
        );
        const allowed =
          pref?.email !== false &&
          (n.kind === 'recall'
            ? pref?.reminders !== false && (await currentRecall(tx, n.appointment_id, n.clinic))
            : row &&
              due(row, n.kind, Date.now()) &&
              (n.kind === row.kind || pref?.reminders !== false));
        await tx.query('UPDATE notifications SET email=$2 WHERE id=$1', [
          id,
          allowed ? 'sending' : 'skipped',
        ]);
        if (allowed) return envelope(id, n.patient_id, n.kind, n.starts_at);
      });
      if (!message) return;
      await sink.send(message);
      await db.query(
        "UPDATE notifications SET email='captured' WHERE id=$1 AND email IN ('sending','uncertain')",
        [id],
      );
    },
  };
}
