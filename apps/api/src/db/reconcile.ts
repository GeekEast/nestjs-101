import 'reflect-metadata';
import { isDeepStrictEqual } from 'node:util';
import { DataSource } from 'typeorm';
import type { Fact } from '@careflow/contracts';
import { replay } from '../appointments/domain';
import { settings } from '../settings';
import { databaseOptions, Visit } from './schema';

// A diagnostic for a lab-sized database. Never run repair from the read path.
export async function reconcile(db: DataSource) {
  return db.transaction('REPEATABLE READ', async (tx) => {
    await tx.query('SET TRANSACTION READ ONLY');
    const visits = await tx.find(Visit);
    const rows: {
      id: string;
      appointment_id: string;
      version: number;
      payload: Fact;
      missing: boolean;
      pending: boolean;
    }[] = await tx.query(`
    SELECT f.id, f.appointment_id, f.version, f.payload, o.seq IS NULL AS missing,
      (o.seq IS NOT NULL AND o.sent_at IS NULL) AS pending
    FROM facts f LEFT JOIN outbox o ON o.event_id=f.id ORDER BY f.appointment_id,f.version`);
    const billed = new Set(
      (
        (await tx.query('SELECT appointment_id FROM invoices')) as { appointment_id: string }[]
      ).map((x) => x.appointment_id),
    );
    const streams = new Map<string, Fact[]>();
    const issues: { id: string; issue: string }[] = [];
    for (const { id, appointment_id, version, payload, missing } of rows) {
      if (missing) issues.push({ id, issue: 'missing outbox' });
      if (
        id !== payload.eventId ||
        version !== payload.version ||
        appointment_id !== payload.appointmentId
      )
        issues.push({ id, issue: 'invalid envelope' });
      const stream = streams.get(appointment_id) ?? [];
      stream.push(payload);
      streams.set(appointment_id, stream);
    }
    for (const visit of visits) {
      const id = visit.id;
      try {
        const state = replay(streams.get(id) ?? []);
        if (
          state.clinic !== visit.clinic ||
          state.patientId !== visit.patientId ||
          state.doctorId !== visit.doctorId ||
          state.slotId !== visit.slotId ||
          +state.startsAt !== +visit.startsAt ||
          state.status !== visit.status ||
          !isDeepStrictEqual(state.terms, visit.terms) ||
          state.version !== visit.version
        )
          issues.push({ id, issue: 'snapshot drift' });
        if ((state.status === 'completed') !== billed.has(id))
          issues.push({ id, issue: 'invoice mismatch' });
      } catch {
        issues.push({ id, issue: 'invalid stream' });
      }
    }
    return {
      appointments: visits.length,
      events: rows.length,
      pending: rows.filter((row) => row.pending).length,
      issues,
    };
  });
}

async function main() {
  const db = await new DataSource(databaseOptions(settings('postgres').database)).initialize();
  try {
    const report = await reconcile(db);
    console.log(JSON.stringify(report, null, 2));
    if (report.issues.length) process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}
if (require.main === module) void main();
