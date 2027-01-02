import {
  CommandHandler,
  QueryHandler,
  type ICommandHandler,
  type IQueryHandler,
} from '@nestjs/cqrs';
import { DataSource } from 'typeorm';
import { RuleViolation, type Actor } from '../appointments/domain';
import { audit } from '../db/audit';
import { sampleClinicians } from '../db/sample-schedule';
import { readCatalogue, termsFor } from '../catalogue';
import type { Page } from '../dto';
import type { DecisionInput, Preferences, WaitlistBoard, WaitlistEntry } from './views';
import { finishRequest } from './store';

export class JoinWaitlist {
  constructor(
    readonly actor: Actor,
    readonly preferences: Preferences,
  ) {}
}
@CommandHandler(JoinWaitlist)
class JoinHandler implements ICommandHandler<JoinWaitlist> {
  constructor(private readonly db: DataSource) {}
  execute({ actor, preferences: p }: JoinWaitlist) {
    return this.db.transaction(async (tx) => {
      const { services } = await readCatalogue(tx, actor.clinic);
      if (!services.some((s) => s.options.some((o) => o.id === p.optionId)))
        throw new RuleViolation('missing');
      const [old] = await tx.query(
        `SELECT id FROM cancellation_list WHERE clinic=$1 AND patient_id=$2 AND state IN ('waiting','offered')`,
        [actor.clinic, actor.id],
      );
      if (old) await finishRequest(tx, old.id);
      const [entry] = await tx.query(
        `INSERT INTO cancellation_list(clinic,patient_id,option_id,preferred,period,through)
 SELECT $1,$2,$3,$4,$5,(now() AT TIME ZONE 'Australia/Sydney')::date+($6::int-1)
 WHERE $4::uuid IS NULL OR EXISTS (SELECT FROM members WHERE id=$4 AND clinic=$1 AND role='practitioner' AND access_state='active')
 RETURNING id`,
        [actor.clinic, actor.id, p.optionId, p.doctorId, p.period, p.days],
      );
      if (!entry) throw new RuleViolation('missing');
      await audit(tx, actor, 'waitlist.joined', entry.id);
    });
  }
}

export class LeaveWaitlist {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly state: DecisionInput['state'],
  ) {}
}
@CommandHandler(LeaveWaitlist)
class LeaveHandler implements ICommandHandler<LeaveWaitlist> {
  constructor(private readonly db: DataSource) {}
  execute({ actor, id, state }: LeaveWaitlist) {
    return this.db.transaction((tx) => finishRequest(tx, id, actor, state));
  }
}

export class GetQueue {
  constructor(
    readonly actor: Actor,
    readonly page: Pick<Page, 'offset' | 'limit'>,
  ) {}
}
const visible = `w.clinic=$1 AND ($2::uuid IS NULL OR w.patient_id=$2) AND
 ((w.state='waiting' AND w.through>=(now() AT TIME ZONE 'Australia/Sydney')::date)
 OR (w.state='offered' AND w.deadline>now()))`;

@QueryHandler(GetQueue)
class QueueHandler implements IQueryHandler<GetQueue> {
  constructor(private readonly db: DataSource) {}
  execute({ actor, page }: GetQueue): Promise<WaitlistBoard> {
    const patient = actor.role === 'patient';
    const args = [actor.clinic, patient ? actor.id : null];
    return this.db.transaction('REPEATABLE READ', async (tx) => {
      const rows = await tx.query<(WaitlistEntry & { handle?: string })[]>(
        `SELECT w.id,w.option_id "optionId",w.state,w.period,
 w.through::text,w.slot_id "slotId",s."startsAt",w.deadline,m.name doctor,m.handle,
 CASE WHEN $2::uuid IS NULL THEN p.name END patient
 FROM cancellation_list w JOIN members p ON p.id=w.patient_id AND p.clinic=w.clinic
 LEFT JOIN slots s ON s.id=w.slot_id AND s.clinic=w.clinic
 LEFT JOIN members m ON m.clinic=w.clinic AND m.id=COALESCE(s."doctorId",w.preferred)
 WHERE ${visible} ORDER BY w.deadline NULLS LAST,w.seq LIMIT $3 OFFSET $4`,
        [...args, page.limit, page.offset],
      );
      const prices = new Map<string, Pick<WaitlistEntry, 'terms' | 'quote'>>();
      if (rows.length)
        for (const service of (await readCatalogue(tx, actor.clinic)).services)
          for (const option of service.options)
            prices.set(option.id, {
              terms: termsFor(service, option),
              ...(patient ? { quote: option.quote } : {}),
            });
      const entries = rows.map(
        ({ handle, doctor, patient: name, slotId, deadline, startsAt, ...row }) => ({
          ...row,
          ...prices.get(row.optionId),
          ...(doctor ? { doctor: sampleClinicians.get(handle!)?.name ?? doctor } : {}),
          ...(name ? { patient: name } : {}),
          ...(slotId ? { slotId, deadline, startsAt } : {}),
        }),
      );
      if (patient)
        return {
          entries,
          waiting: Number(entries[0]?.state === 'waiting'),
          offered: Number(entries[0]?.state === 'offered'),
        };
      const [counts] = await tx.query(
        `SELECT count(*) FILTER(WHERE state='waiting')::int waiting,
 count(*) FILTER(WHERE state='offered')::int offered FROM cancellation_list w WHERE ${visible}`,
        args,
      );
      const [outcomes] = await tx.query(
        `SELECT count(*)::int invited,count(*) FILTER(WHERE state='accepted')::int accepted,
 count(*) FILTER(WHERE state='expired')::int expired FROM cancellation_list
 WHERE clinic=$1 AND offered_at>=now()-interval '7 days'`,
        [actor.clinic],
      );
      return { entries, ...counts, ...outcomes };
    });
  }
}
export const waitlistHandlers = [QueueHandler, LeaveHandler, JoinHandler];
