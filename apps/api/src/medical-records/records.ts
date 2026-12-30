import { Authorization } from '../access/authorization';
import type { AllergyReview, EditRecord } from './models';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { randomUUID } from 'node:crypto';
import type { Actor, Appointment } from '../appointments/domain';
import { visit } from '../db/appointments';
import { audit } from '../db/audit';
import type { RecordOverview, RecordScope, Sharing, Site, TimelineQuery } from './models';
import { history, latest, type Scope } from './queries';

interface Membership {
  account: string;
  sharing: boolean;
  sharingRevision: number;
  allergyStatus: RecordOverview['allergyStatus'];
  allergyRevision: number;
}
const opposite = (clinic: string): Site => (clinic === 'north' ? 'south' : 'north');

@Injectable()
export class MedicalRecords {
  constructor(
    private readonly db: DataSource,
    private readonly authorization: Authorization,
  ) {}

  private async scope(
    tx: EntityManager,
    actor: Actor,
    appointmentId?: string,
  ): Promise<Scope & { visit?: Appointment }> {
    if (actor.role === 'patient' && !appointmentId)
      return { clinic: actor.clinic, patient: actor.id };
    if (actor.role !== 'practitioner' || !appointmentId) throw new ForbiddenException();
    const appointment = await visit(tx, actor, appointmentId, true);
    if (!this.authorization.check(actor, { permission: 'record.treat', visit: appointment }))
      throw new ForbiddenException();
    return { clinic: actor.clinic, patient: appointment.patientId, visit: appointment };
  }

  // Covers patients registered by older replicas during a rolling upgrade.
  private async membership(tx: EntityManager, s: Scope, writing = false) {
    const params = [s.clinic, s.patient];
    await tx.query(
      `INSERT INTO medical_records(clinic,patient_id,account_id)
     SELECT clinic,id,id FROM members WHERE clinic=$1 AND id=$2 AND role='patient'
       AND NOT EXISTS(SELECT 1 FROM medical_records WHERE clinic=$1 AND patient_id=$2)
     ON CONFLICT(clinic,patient_id) DO NOTHING`,
      params,
    );
    const [member]: Membership[] = await tx.query(
      `SELECT account_id AS account,sharing,sharing_revision AS "sharingRevision",
     allergy_status AS "allergyStatus",allergy_revision AS "allergyRevision"
     FROM medical_records WHERE clinic=$1 AND patient_id=$2 FOR ${writing ? 'UPDATE' : 'SHARE'}`,
      params,
    );
    if (!member) throw new ForbiddenException();
    return member;
  }

  private async overviewScope(tx: EntityManager, actor: Actor, q: RecordScope) {
    const s = await this.scope(tx, actor, q.appointmentId);
    const local = await this.membership(tx, s);
    const clinic = s.clinic as Site;
    const [other]: {
      patientId: string;
      account: string;
      sharing: boolean;
      revision: number;
    }[] = await tx.query(
      'SELECT patient_id AS "patientId",account_id AS account,sharing,sharing_revision AS revision FROM medical_records WHERE account_id=$1 AND clinic=$2 FOR SHARE',
      [local.account, opposite(clinic)],
    );
    const disclosure =
      s.visit && other
        ? {
            permission: 'record.read_shared' as const,
            visit: s.visit,
            account: local.account,
            source: { ...other, clinic: opposite(clinic) },
          }
        : undefined;
    return { s, local, clinic, linked: !!other, disclosure };
  }

  private async approval(actor: Actor, q: RecordScope) {
    // Do not keep a visit or consent lock while waiting on the graph.
    const { disclosure } = await this.db.transaction((tx) => this.overviewScope(tx, actor, q));
    if (!disclosure || !(await this.authorization.permits(actor, disclosure))) return;
    // Bind this one answer to the exact visit, both members and the consent version.
    const { account, visit, source } = disclosure;
    return (current: typeof disclosure) =>
      account === current.account &&
      visit.id === current.visit.id &&
      visit.patientId === current.visit.patientId &&
      source.patientId === current.source.patientId &&
      source.revision === current.source.revision;
  }

  async overview(actor: Actor, q: RecordScope): Promise<RecordOverview> {
    const enforce = this.authorization.enforcing && actor.role === 'practitioner';
    const approved = enforce ? await this.approval(actor, q) : undefined;
    return this.db.transaction(async (tx) => {
      if (enforce) {
        const [active] = await tx.query(
          "SELECT 1 FROM members WHERE clinic=$1 AND id=$2 AND role='practitioner' AND access_state='active' FOR SHARE",
          [actor.clinic, actor.id],
        );
        if (!active) throw new ForbiddenException();
      }
      const { s, local, clinic, linked, disclosure } = await this.overviewScope(tx, actor, q);
      const { allergyStatus, allergyRevision, sharing, sharingRevision } = local;
      const items = await latest(tx, s);
      const recent = (await history(tx, s, { kind: 'visit' }, 3)).items;
      const view: RecordOverview = {
        clinic,
        allergyStatus,
        allergyRevision,
        items,
        recent,
        shared: [],
      };
      if (actor.role === 'patient') {
        Object.assign(view, { linked, sharing, sharingRevision });
      } else if (
        disclosure &&
        this.authorization.check(actor, disclosure) &&
        (!enforce || approved?.(disclosure))
      ) {
        // Only active verified facts. Never pass another clinic's identifiers or correction notes.
        const source = await latest(tx, {
          clinic: opposite(clinic),
          patient: disclosure.source.patientId,
        });
        view.shared = source
          .filter((i) => i.status === 'active' && i.verification === 'confirmed')
          .map(({ label, detail, kind, recordedAt, severity }) => ({
            label,
            detail,
            kind,
            recordedAt,
            severity,
          }));
        await audit(tx, actor, 'record.shared.read', s.patient);
      }
      await audit(tx, actor, 'record.read', s.patient);
      return view;
    });
  }

  async timeline(actor: Actor, q: TimelineQuery) {
    return this.db.transaction(async (tx) => {
      const s = await this.scope(tx, actor, q.appointmentId);
      const page = await history(tx, s, q);
      await audit(tx, actor, 'record.timeline', s.patient);
      return page;
    });
  }

  async join(actor: Actor, destination: Site) {
    return this.db.transaction(async (tx) => {
      const s = await this.scope(tx, actor);
      if (opposite(s.clinic) !== destination) throw new BadRequestException();
      // Hosted enrollment needs a fresh, verified subject binding. The
      // legacy record-only operation cannot grant access at a new clinic.
      if (
        (
          await tx.query('SELECT 1 FROM oidc_members WHERE clinic=$1 AND member_id=$2', [
            s.clinic,
            s.patient,
          ])
        ).length
      )
        throw new ForbiddenException();
      const { account } = await this.membership(tx, s, true);
      const id = randomUUID();
      const rows = await tx.query(
        `INSERT INTO members(clinic,id,handle,name,password,role)
      SELECT $3,$4,handle,name,'','patient' FROM members WHERE clinic=$1 AND id=$2 AND role='patient'
      ON CONFLICT(clinic,handle) DO NOTHING RETURNING id`,
        [s.clinic, s.patient, destination, id],
      );
      if (!rows.length) throw new ConflictException();
      await tx.query(
        'INSERT INTO medical_records(clinic,patient_id,account_id) VALUES ($1,$2,$3)',
        [destination, id, account],
      );
      await audit(tx, actor, 'record.join.' + destination, s.patient);
    });
  }

  async share(actor: Actor, input: Sharing) {
    return this.db.transaction(async (tx) => {
      const s = await this.scope(tx, actor);
      if (opposite(s.clinic) !== input.clinic) throw new BadRequestException();
      const member = await this.membership(tx, s, true);
      if (member.sharingRevision !== input.expectedRevision) throw new ConflictException();
      const linked = await tx.query(
        'SELECT 1 FROM medical_records WHERE clinic=$1 AND account_id=$2',
        [input.clinic, member.account],
      );
      if (!linked.length) throw new ConflictException();
      await tx.query(
        'UPDATE medical_records SET sharing=$3,sharing_revision=sharing_revision+1 WHERE clinic=$1 AND patient_id=$2',
        [s.clinic, s.patient, input.enabled],
      );
      await audit(
        tx,
        actor,
        (input.enabled ? 'record.grant.' : 'record.revoke.') + input.clinic,
        s.patient,
      );
    });
  }
  async edit(actor: Actor, input: EditRecord) {
    validateEntry(input);
    return this.db.transaction(async (tx) => {
      const s = await this.scope(tx, actor, input.appointmentId);
      await this.membership(tx, s, true);
      const {
        appointmentId,
        entryId,
        expectedRevision,
        kind,
        label,
        detail,
        source,
        verification,
        status,
        severity,
        reason,
      } = input;
      const previous = (await latest(tx, s)).find(
        (row) => row.entryId === entryId.toLowerCase(),
      );
      if (
        entryId.toLowerCase() === s.patient ||
        (previous?.revision ?? 0) !== expectedRevision ||
        (previous && previous.kind !== kind) ||
        previous?.status === 'entered-in-error'
      )
        throw new ConflictException();
      const data = {
        label: label.trim(),
        detail: detail.trim(),
        source,
        verification,
        status,
        severity,
        reason: reason?.trim(),
      };
      await tx.query(append, [
        s.clinic,
        s.patient,
        entryId,
        expectedRevision + 1,
        actor.id,
        appointmentId,
        kind,
        data,
      ]);
      if (kind === 'allergy') {
        const active = (await latest(tx, s)).some(
          (e) => e.kind === 'allergy' && e.status === 'active',
        );
        await tx.query(
          'UPDATE medical_records SET allergy_revision=allergy_revision+1,allergy_status=$3 WHERE clinic=$1 AND patient_id=$2',
          [s.clinic, s.patient, active ? 'recorded' : 'unknown'],
        );
      }
      await audit(tx, actor, 'record.revise', entryId);
    });
  }

  async review(actor: Actor, input: AllergyReview) {
    return this.db.transaction(async (tx) => {
      const s = await this.scope(tx, actor, input.appointmentId);
      const member = await this.membership(tx, s, true);
      if (
        member.allergyRevision !== input.expectedRevision ||
        member.allergyStatus === 'recorded'
      )
        throw new ConflictException();
      await tx.query(
        'UPDATE medical_records SET allergy_revision=allergy_revision+1,allergy_status=$3 WHERE clinic=$1 AND patient_id=$2',
        [s.clinic, s.patient, input.status],
      );
      await tx.query(append, [
        s.clinic,
        s.patient,
        s.patient,
        input.expectedRevision + 1,
        actor.id,
        input.appointmentId,
        'review',
        { label: 'Allergy review', detail: '', status: input.status },
      ]);
      await audit(tx, actor, 'record.review', s.patient);
    });
  }
}

const append = `INSERT INTO medical_record_revisions(clinic,patient_id,entry_id,revision,author_id,appointment_id,kind,detail)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8)`;

function validateEntry(input: EditRecord) {
  const { kind, verification, status, severity, detail, reason, expectedRevision } = input;
  if (
    (expectedRevision > 0 && !reason?.trim()) ||
    (expectedRevision === 0 && status === 'entered-in-error') ||
    (kind === 'allergy' ? !severity || !detail.trim() : severity !== undefined) ||
    (kind === 'medication' && !detail.trim()) ||
    (status === 'stopped' && kind !== 'medication') ||
    (status === 'inactive' && kind === 'medication') ||
    (status === 'resolved' && kind !== 'condition') ||
    (verification === 'refuted' && status === 'active') ||
    (verification === 'provisional' && kind !== 'condition')
  )
    throw new BadRequestException('Check the category, state and correction reason.');
}
