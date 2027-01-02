import { Injectable, Inject, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { type Actor, RuleViolation } from '../appointments/domain';
import { audit } from '../db/audit';
import { sampleClinicians } from '../db/sample-schedule';
import { readCatalogue } from '../catalogue';
import { SETTINGS, Settings } from '../settings';
import { activities } from '../notifications/activities';
import { mailpit } from '../notifications/mailpit';
import type { DeskMember, DeskOpening, DeskSchedule, DeskAction, DeskVisit } from './views';

const person = "jsonb_build_object('id',p.id,'handle',p.handle,'name',p.name)";
const schedule = `a."startsAt" >= ($2::date::timestamp AT TIME ZONE 'Australia/Sydney')
 AND a."startsAt" < (($2::date+1)::timestamp AT TIME ZONE 'Australia/Sydney')`;
function display(d: DeskMember) {
  return { ...d, name: sampleClinicians.get(d.handle)?.name ?? d.name };
}
@Injectable()
export class SupportDesk {
  constructor(
    private readonly db: DataSource,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  // Allowlist operational fields. No chart joins, profile data, room identifiers or gateway references.
  private async visits(actor: Actor, scope: 'day' | 'patient' | 'billing', param?: string) {
    const where =
      scope === 'day'
        ? schedule
        : scope === 'patient'
          ? 'a."patientId"=$2'
          : 'i.appointment_id IS NOT NULL';
    const order =
      scope === 'day'
        ? 'a."startsAt"'
        : scope === 'patient'
          ? `a.status IN ('completed','cancelled'), CASE WHEN a.status IN ('scheduled','in_progress') THEN a."startsAt" END,a."startsAt" DESC`
          : '(i.review_reason IS NOT NULL AND i.reviewed_at IS NULL) DESC,a."startsAt" DESC';
    const visits = await this.db.query<DeskVisit[]>(
      `SELECT a.id,a.status,a.version,a."startsAt",a.terms, to_char(f.first_day,'YYYY-MM-DD') AS "followFrom",to_char(f.last_day,'YYYY-MM-DD') AS "followTo", a.arrival_id IS NOT NULL AS arrived,a.called_at IS NOT NULL AS called,
 ${person} AS patient,jsonb_build_object('id',d.id,'handle',d.handle,'name',d.name) AS doctor,
 CASE WHEN i.appointment_id IS NOT NULL THEN jsonb_build_object('status',i.status,'cents',i.cents,'stripe',i.stripe_attempt IS NOT NULL,'review',i.review_reason,'reviewedAt',i.reviewed_at) END AS invoice,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',n.id,'kind',n.kind,'createdAt',n.created_at,'email',n.email) ORDER BY n.created_at DESC)
 FROM notifications n WHERE n.clinic=a.clinic AND n.appointment_id=a.id AND n.patient_id=a."patientId" AND n.version=a.version),'[]') AS messages
 FROM appointments a JOIN members p ON p.clinic=a.clinic AND p.id=a."patientId"
 JOIN members d ON d.clinic=a.clinic AND d.id=a."doctorId"
 LEFT JOIN follow_ups f ON f.clinic=a.clinic AND f.booking=a.id
 LEFT JOIN invoices i ON i.clinic=a.clinic AND i.appointment_id=a.id
 WHERE a.clinic=$1 AND ${where} ORDER BY ${order},a.id ${scope === 'day' ? '' : 'LIMIT 100'}`,
      param ? [actor.clinic, param] : [actor.clinic],
    );
    return visits.map((v) => ({ ...v, doctor: display(v.doctor) }));
  }
  async day(actor: Actor, date: string): Promise<DeskSchedule> {
    const [visits, doctors, openings, catalogue] = await Promise.all([
      this.visits(actor, 'day', date),
      this.db.query<DeskMember[]>(
        "SELECT id,handle,name FROM members WHERE clinic=$1 AND role='practitioner' AND access_state='active' ORDER BY handle",
        [actor.clinic],
      ),
      this.db.query<DeskOpening[]>(
        `SELECT a.id,a."startsAt",a."doctorId",a.option_ids AS "optionIds" FROM slots a
 WHERE a.clinic=$1 AND EXISTS (SELECT 1 FROM members d WHERE d.id=a."doctorId" AND d.clinic=a.clinic AND d.access_state='active') AND a.published AND ${schedule} AND a."startsAt">now() AND cardinality(a.option_ids)>0
 AND NOT cancellation_hold(a.id)
 AND NOT EXISTS (SELECT 1 FROM appointments v WHERE v.clinic=a.clinic AND v."slotId"=a.id AND v.status<>'cancelled') ORDER BY a."startsAt",a.id`,
        [actor.clinic, date],
      ),
      readCatalogue(this.db.manager, actor.clinic),
    ]);
    return { visits, doctors: doctors.map(display), openings, catalogue };
  }
  search(actor: Actor, q: string) {
    return this.db.query<DeskMember[]>(
      `SELECT id,handle,name FROM members WHERE clinic=$1 AND role='patient'
 AND (strpos(lower(name),lower($2))>0 OR strpos(lower(handle),lower($2))>0)
 ORDER BY (handle=lower($2)) DESC, lower(name), id LIMIT 30`,
      [actor.clinic, q.trim()],
    );
  }
  async patient(actor: Actor, id: string) {
    const [patient] = await this.db.query<DeskMember[]>(
      "SELECT id,handle,name FROM members WHERE clinic=$1 AND id=$2 AND role='patient'",
      [actor.clinic, id],
    );
    if (!patient) throw new RuleViolation('missing');
    const visits = await this.visits(actor, 'patient', id);
    return { patient, visits };
  }
  billing(actor: Actor) {
    return this.visits(actor, 'billing');
  }
  activity(actor: Actor) {
    return this.db.query<DeskAction[]>(
      `SELECT l.action,l.at,l.reason,m.handle AS staff,${person} AS patient FROM audit l
 JOIN members m ON m.clinic=l.clinic AND m.id=l.actor_id AND m.role IN ('receptionist','admin')
 JOIN appointments a ON a.id=l.target AND a.clinic=l.clinic
 JOIN members p ON p.clinic=l.clinic AND p.id=a."patientId"
 WHERE l.clinic=$1 AND l.action=ANY($2) ORDER BY l.seq DESC LIMIT 100`,
      [
        actor.clinic,
        [
          'booked',
          'rescheduled',
          'cancelled',
          'room.check-in',
          'refund.simulate',
          'refund.requested',
          'refund.retry',
          'refund.exception',
          'refund.succeeded',
          'billing.review',
          'billing.resolved',
          'email.check',
          'follow_up.callback',
          'follow_up.unreachable',
          'follow_up.review',
          'follow_up.decline',
        ],
      ],
    );
  }
  async review(actor: Actor, id: string, reason?: string) {
    await this.db.transaction(async (tx) => {
      const [rows] = await tx.query(
        reason
          ? `UPDATE invoices SET review_reason=$3,reviewed_at=NULL WHERE clinic=$1 AND appointment_id=$2 AND status!='refunded' AND (review_reason IS NULL OR reviewed_at IS NOT NULL) RETURNING appointment_id`
          : `UPDATE invoices SET reviewed_at=now() WHERE clinic=$1 AND appointment_id=$2 AND review_reason IS NOT NULL AND reviewed_at IS NULL AND NOT EXISTS(SELECT FROM refund_orders o WHERE o.clinic=$1 AND o.visit=$2) RETURNING appointment_id`,
        reason ? [actor.clinic, id, reason] : [actor.clinic, id],
      );
      if (!rows.length) throw new RuleViolation('transition');
      await audit(tx, actor, reason ? 'billing.review' : 'billing.resolved', id, reason);
    });
  }
  async retry(actor: Actor, id: string) {
    if (!this.settings.notifications) throw new RuleViolation('transition');
    const [notice] = await this.db.query<{ email: string; visit: string }[]>(
      `SELECT n.email,a.id AS visit FROM notifications n JOIN appointments a
 ON n.clinic=a.clinic AND n.appointment_id=a.id AND n.patient_id=a."patientId" AND n.version=a.version
 WHERE n.clinic=$1 AND n.id=$2 AND n.email IN ('pending','uncertain')`,
      [actor.clinic, id],
    );
    if (!notice) throw new RuleViolation('missing');
    await audit(this.db.manager, actor, 'email.check', notice.visit);
    try {
      const sink = this.settings.durable
        ? (await import('../notifications/worker')).devTransport().sink
        : mailpit;
      if (notice.email === 'uncertain') {
        // A negative lookup never authorises another send.
        if (!(await sink.found(id))) throw new RuleViolation('transition');
        await this.db.query(
          "UPDATE notifications SET email='captured' WHERE id=$1 AND clinic=$2 AND email='uncertain'",
          [id, actor.clinic],
        );
      } else await activities(this.db, sink).capture(id);
    } catch (e) {
      if (e instanceof RuleViolation) throw e;
      throw new ServiceUnavailableException('Delivery not confirmed');
    }
  }
}
