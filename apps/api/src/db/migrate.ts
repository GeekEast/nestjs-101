import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { settings } from '../settings';
import { databaseOptions } from './schema';

async function migrate() {
  const profile = process.env.CAREFLOW_PROJECT_PERMISSIONS;
  if (
    profile !== undefined &&
    (profile !== 'dev' ||
      process.env.CLOUD_GRANTS !== 'true' ||
      process.env.PREVIEW_ROLE ||
      process.env.PREVIEW_HOST)
  )
    throw Error('Unexpected projection settings');
  const db = await new DataSource(
    databaseOptions(settings('postgres').database, profile ? 'authorization-dev' : undefined),
  ).initialize();
  try {
    // A rolling release and a retried job must not race TypeORM's history check.
    const lock = db.createQueryRunner();
    await lock.connect();
    await lock.query('SELECT pg_advisory_lock(8271041)');
    const applied = await db.runMigrations().finally(async () => {
      await lock.query('SELECT pg_advisory_unlock(8271041)');
      await lock.release();
    });
    if (process.env.CLOUD_GRANTS === 'true')
      await db.query(`
      GRANT SELECT,INSERT,DELETE ON request_receipts,oidc_pending TO careflow_api;
      GRANT UPDATE(expires_at) ON request_receipts TO careflow_api;
      GRANT SELECT ON staff_workplaces TO careflow_api;
      GRANT SELECT, INSERT(name,handle,password) ON patient_accounts TO careflow_api;
      GRANT SELECT, INSERT, DELETE, UPDATE ON account_sessions TO careflow_api;
      GRANT EXECUTE ON FUNCTION prepare_patient(text,text,text),open_patient_membership(text,text) TO careflow_api;
      GRANT SELECT ON oidc_members TO careflow_api;
      GRANT INSERT,DELETE ON oidc_signup TO careflow_api;
      GRANT SELECT(expires_at) ON oidc_signup TO careflow_api;
      GRANT EXECUTE ON FUNCTION enroll_patient(text,text,text,text) TO careflow_api;
      GRANT SELECT, INSERT, UPDATE ON members,slots,appointments,charts,invoices TO careflow_api;
      GRANT SELECT,INSERT,UPDATE,DELETE ON sessions,waiting_tickets,note_templates TO careflow_api;
      GRANT SELECT,INSERT,UPDATE ON note_template_defaults TO careflow_api;
      GRANT SELECT,INSERT ON medical_records,medical_record_revisions TO careflow_api;
      GRANT UPDATE(sharing,sharing_revision,allergy_status,allergy_revision) ON medical_records TO careflow_api;
      GRANT SELECT,INSERT ON facts,audit,outbox TO careflow_api;
      GRANT SELECT ON activity_inbox TO careflow_api;
      GRANT SELECT ON organizations,locations,healthcare_services,service_options TO careflow_api;
      GRANT INSERT ON notification_outbox TO careflow_api;
      GRANT SELECT, UPDATE(lease,available_at,accepted_at) ON notification_outbox TO careflow_api;
      GRANT SELECT,INSERT,UPDATE(first_day,last_day,modes,any_doctor,state,booking,revision,help,review,callback) ON follow_ups TO careflow_api;
      GRANT SELECT, INSERT(clinic,id,visit,uploader,format,content,bytes),
        UPDATE(state,revision,expires,shared_at,content,attempts,retry_at) ON clinical_files TO careflow_api;
      GRANT SELECT,INSERT ON care_entries,service_edits,care_alerts,care_alert_seen TO careflow_api;
      GRANT SELECT ON care_signal,care_responsibility TO careflow_api;
      GRANT UPDATE(tracking,next_check,cover_to,cover_revision,respond_by,cover_until,accepted) ON care_items TO careflow_api;
      GRANT SELECT,INSERT,UPDATE(state,revision,updated_at,assigned,due,last_entry) ON care_items TO careflow_api;
      GRANT SELECT,INSERT,UPDATE(revision) ON care_seen TO careflow_api;
      GRANT UPDATE(name,fee_cents) ON healthcare_services TO careflow_api;
      GRANT SELECT,INSERT,UPDATE(state,check_after,provider_id) ON refund_orders TO careflow_api;
      GRANT EXECUTE ON FUNCTION cancellation_hold(uuid) TO careflow_api;
      GRANT SELECT,INSERT,UPDATE(state,slot_id,offered_at,deadline,released_by,closed_at) ON cancellation_list TO careflow_api;
      GRANT SELECT,INSERT ON follow_up_events TO careflow_api;
      GRANT SELECT,INSERT,UPDATE ON notification_preferences TO careflow_api;
      GRANT SELECT,INSERT,UPDATE(read_at,email) ON notifications TO careflow_api;
      GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO careflow_api;
      GRANT SELECT, UPDATE ON outbox TO careflow_relay;
      GRANT SELECT(event_id,traceparent,created_at) ON outbox TO careflow_worker;
      GRANT SELECT(id) ON facts TO careflow_worker;
      GRANT INSERT ON activity_inbox TO careflow_worker;
    `);
    if (process.env.CAREFLOW_GRANT_FILES === 'dev') {
      if (profile !== 'dev') throw Error('Private Dev file worker required');
      await db.query(
        'GRANT EXECUTE ON FUNCTION public.claim_visit_file(), public.complete_visit_file(uuid, int, text) TO careflow_files',
      );
    }
    console.log(
      'Applied migrations:',
      applied.map((m) => m.name),
    );
  } finally {
    await db.destroy();
  }
}
void migrate().catch((error: unknown) => {
  const code = (error as { code?: string })?.code;
  if (code && /^[A-Z0-9_]{4,45}$/.test(code)) console.error('Migration error code', code);
  console.error('Migration failed. Check database connectivity and schema history.');
  process.exitCode = 1;
});
