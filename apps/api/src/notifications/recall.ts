import type { DataSource, EntityManager } from 'typeorm';

// Match Sydney civil dates, including the 23 and 25 hour days. The originating
// completion version is immutable. Each plan has at most one reminder.
const due = `f.state='open' AND f.first_day <= (now() AT TIME ZONE 'Australia/Sydney')::date`;
export async function prepareRecalls(db: DataSource) {
  return db.transaction(async (tx) => {
    await tx.query(`WITH ready AS (
 SELECT f.clinic,f.source,a.version,a."patientId",f.first_day,p.email
 FROM follow_ups f JOIN appointments a ON a.clinic=f.clinic AND a.id=f.source
 LEFT JOIN notification_preferences p ON p.clinic=f.clinic AND p.patient_id=a."patientId"
 WHERE ${due} AND p.reminders IS NOT FALSE
 AND NOT EXISTS(SELECT 1 FROM notifications n WHERE n.appointment_id=f.source AND n.kind='recall')
 ORDER BY f.first_day,f.source LIMIT 50 FOR UPDATE OF f SKIP LOCKED
 )
 INSERT INTO notifications(id,clinic,patient_id,appointment_id,version,kind,starts_at,email)
 SELECT gen_random_uuid(),clinic,"patientId",source,version,'recall',first_day::timestamp AT TIME ZONE 'Australia/Sydney',
 CASE WHEN email IS FALSE THEN 'off' ELSE 'pending' END FROM ready ON CONFLICT DO NOTHING`);
    const pending = await tx.query<
      { id: string }[]
    >(`SELECT id FROM notifications WHERE kind='recall'
 AND email IN ('pending','sending') ORDER BY created_at,id LIMIT 12`);
    return pending.map((row) => row.id);
  });
}

export async function currentRecall(tx: EntityManager, id: string, clinic: string) {
  const [row] = await tx.query(
    `SELECT 1 FROM follow_ups f WHERE f.source=$1 AND f.clinic=$2 AND ${due} FOR SHARE`,
    [id, clinic],
  );
  return !!row;
}

export const visibleRecall = `EXISTS (SELECT 1 FROM follow_ups f WHERE f.source=notifications.appointment_id
 AND f.clinic=notifications.clinic AND ${due})`;
