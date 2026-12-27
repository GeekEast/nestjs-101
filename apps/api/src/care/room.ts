import {
  Body,
  Controller,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  Req,
  HttpCode,
  Inject,
  Get,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiConflictResponse,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsIn, IsInt, IsUUID, Min } from 'class-validator';
import { Scribe, openWindow, statuses, type Speaker } from '../video/scribe';
import { randomUUID } from 'node:crypto';
import { SETTINGS, Settings } from '../settings';
import { DataSource } from 'typeorm';
import { Current, Needs, Roles, portalRole, SessionRequest } from '../access/access';
import { Actor, Chart, RuleViolation, prescriptionStates } from '../appointments/domain';
import { visit } from '../db/appointments';
import { audit } from '../db/audit';
import { sampleClinicians } from '../db/sample-schedule';

class CheckIn {
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) expectedVersion!: number;
}
class Arrival {
  @ApiProperty({ format: 'uuid' }) @IsUUID() arrivalId!: string;
}
const consentActions = ['request', 'grant', 'decline', 'withdraw'] as const;
const consentStates = ['unrequested', 'requested', 'granted', 'declined', 'withdrawn'] as const;
type ConsentState = (typeof consentStates)[number];
class ConsentChoice extends Arrival {
  @ApiProperty({ enum: [...consentActions] })
  @IsIn(consentActions)
  action!: (typeof consentActions)[number];
  @ApiProperty({ enum: ['demo-v1', 'local-v1'] })
  @IsIn(['demo-v1', 'local-v1'])
  notice!: 'demo-v1' | 'local-v1';
}
const transitions = {
  request: ['unrequested', 'requested'],
  grant: ['requested', 'granted'],
  decline: ['requested', 'declined'],
  withdraw: ['granted', 'withdrawn'],
} as const;

class TranscriptTurn {
  @ApiProperty({ enum: ['patient', 'practitioner'] }) speaker!: Speaker;
  @ApiProperty() text!: string;
}
class RoomEntry extends Arrival {
  @ApiPropertyOptional({
    enum: [...consentStates],
    description: 'Explicit permission for local English transcription during this video only.',
  })
  localConsent?: ConsentState;
  @ApiPropertyOptional({ enum: [...statuses] }) scribeStatus?: (typeof statuses)[number];
  @ApiPropertyOptional({ type: [TranscriptTurn] }) turns?: TranscriptTurn[];
  @ApiPropertyOptional({ type: [TranscriptTurn] }) partial?: TranscriptTurn[];
  @ApiPropertyOptional({
    enum: [...consentStates],
    description: 'Demo consent only. Never authorizes media processing.',
  })
  scribeConsent?: ConsentState;
  @ApiPropertyOptional({ enum: ['ready', 'open', 'ended'] }) video?: 'ready' | 'open' | 'ended';
  @ApiPropertyOptional({
    enum: [...prescriptionStates],
    description: 'Simulation status during the active consultation only.',
  })
  prescription?: Chart['prescription'];
  @ApiPropertyOptional() reason?: string;
  @ApiPropertyOptional({ type: 'integer' }) intakeRevision?: number;
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() startsAt!: Date;
  @ApiProperty() arrivedAt!: Date;
  @ApiProperty({ enum: ['waiting', 'called', 'in_progress'] }) phase!:
    'waiting' | 'called' | 'in_progress';
}
type Action =
  { kind: 'check-in'; expectedVersion: number } | { kind: 'call' | 'leave'; arrivalId: string };

@Injectable()
export class ConsultationRoom {
  constructor(
    private readonly db: DataSource,
    @Inject(SETTINGS) private readonly settings: Settings,
    private readonly scribe: Scribe,
  ) {}
  private get column() {
    return this.settings.scribe ? 'scribe_local_v1' : 'scribe_demo_v1';
  }
  private get eligible() {
    return this.settings.scribe
      ? openWindow + ' AND a.video_started_at IS NOT NULL'
      : openWindow;
  }
  async list(actor: Actor, portalSession: boolean) {
    const patient = actor.role === 'patient';
    const rows: (RoomEntry & { handle: string })[] = await this.db.query(
      `
     SELECT a.id,a.arrival_id AS "arrivalId",a."startsAt",a.arrived_at AS "arrivedAt",m.name,m.handle,
       CASE WHEN $3::boolean AND ${this.eligible} THEN coalesce(a.${this.column},'unrequested') END AS "scribeConsent",
       ${
         this.settings.video
           ? `CASE WHEN a.terms->>'mode'='video' THEN
          CASE WHEN a.video_ended_at IS NOT NULL OR a.video_started_at <= now() - interval '60 minutes' THEN 'ended'
            WHEN a.video_started_at IS NOT NULL THEN 'open' ELSE 'ready' END END AS video,`
           : ''
       }
       CASE WHEN a.status='in_progress' THEN c.chart->>'prescription' END AS prescription,
       ${patient ? '' : `c.intake->'submitted'->>'reason' AS reason, (c.intake->'submitted'->>'revision')::integer AS "intakeRevision",`}
       CASE WHEN a.status='in_progress' THEN 'in_progress'
            WHEN a.called_at IS NOT NULL THEN 'called' ELSE 'waiting' END AS phase
     FROM appointments a JOIN members m ON a.clinic=m.clinic AND m.id=a."${patient ? 'doctorId' : 'patientId'}"
     JOIN charts c ON c.clinic=a.clinic AND c."appointmentId"=a.id
     WHERE a.clinic=$1 AND a."${patient ? 'patientId' : 'doctorId'}"=$2 AND a.arrival_id IS NOT NULL
       AND a.status IN ('scheduled','in_progress')
     ORDER BY a.called_at NULLS LAST,a."startsAt",a.arrived_at,a.id`,
      [actor.clinic, actor.id, portalSession],
    );
    return rows.map(
      ({ handle, reason, intakeRevision, prescription, video, scribeConsent, ...row }) => ({
        ...(scribeConsent
          ? this.settings.scribe
            ? { localConsent: scribeConsent }
            : { scribeConsent }
          : {}),
        ...(this.settings.scribe && scribeConsent === 'granted'
          ? this.scribe.read(
              row.id,
              row.arrivalId,
              !patient && actor.claims.includes('consult'),
            )
          : {}),
        ...(video ? { video } : {}),
        ...(prescription ? { prescription } : {}),
        ...(reason ? { reason, intakeRevision } : {}),
        ...row,
        name: patient ? (sampleClinicians.get(handle)?.name ?? row.name) : row.name,
      }),
    );
  }
  async consent(actor: Actor, id: string, choice: ConsentChoice) {
    const request = choice.action === 'request';
    if (
      request
        ? actor.role !== 'practitioner' || !actor.claims.includes('consult')
        : actor.role !== 'patient'
    )
      throw new ForbiddenException();
    const [from, to] = transitions[choice.action];
    if (choice.notice !== (this.settings.scribe ? 'local-v1' : 'demo-v1'))
      throw new ConflictException('Refresh the notice');
    const changed = await this.db.transaction(async (tx) => {
      // Serialize decisions with video end and visit completion. Only a retry of
      // the current result is safe. Never revive a declined or withdrawn choice.
      const [row] = await tx.query(
        `SELECT a.arrival_id,coalesce(a.${this.column},'unrequested') AS state
        FROM appointments a WHERE a.clinic=$1 AND a.id=$2 AND a."${request ? 'doctorId' : 'patientId'}"=$3 FOR UPDATE`,
        [actor.clinic, id, actor.id],
      );
      if (!row) throw new NotFoundException();
      if (row.arrival_id !== choice.arrivalId || (row.state !== from && row.state !== to))
        throw new ConflictException('Check the current visit and choice');
      const [active] = await tx.query(
        `SELECT 1 FROM appointments a WHERE a.clinic=$1 AND a.id=$2 AND ${this.eligible}`,
        [actor.clinic, id],
      );
      if (!active) throw new ConflictException('Consent is closed');
      if (row.state === to) return;
      await tx.query(`UPDATE appointments SET ${this.column}=$3 WHERE clinic=$1 AND id=$2`, [
        actor.clinic,
        id,
        to,
      ]);
      await audit(tx, actor, 'scribe.' + choice.notice + '.' + to, id);
      return true;
    });
    if (this.settings.scribe && to === 'withdrawn') this.scribe.stop(id, choice.arrivalId);
    if (this.settings.scribe && changed && to === 'granted')
      await this.scribe.start(id, choice.arrivalId);
  }
  async change(actor: Actor, id: string, action: Action) {
    return this.db.transaction(async (tx) => {
      const appointment = await visit(tx, actor, id, true);
      if (appointment.status !== 'scheduled') throw new RuleViolation('transition');
      const key = [actor.clinic, id];
      const [current] = await tx.query(
        'SELECT arrival_id,called_at FROM appointments WHERE clinic=$1 AND id=$2',
        key,
      );
      if (action.kind === 'check-in') {
        if (appointment.version !== action.expectedVersion) throw new RuleViolation('stale');
        if (current.arrival_id) return { arrivalId: current.arrival_id };
        const arrivalId = randomUUID();
        await tx.query(
          'UPDATE appointments SET arrival_id=$3,arrived_at=now() WHERE clinic=$1 AND id=$2',
          [...key, arrivalId],
        );
        await audit(tx, actor, 'room.check-in', id);
        return { arrivalId };
      }
      if (current.arrival_id !== action.arrivalId) throw new RuleViolation('stale');
      if (action.kind === 'call') {
        if (current.called_at) throw new RuleViolation('transition');
        await tx.query(
          'UPDATE appointments SET called_at=now() WHERE clinic=$1 AND id=$2',
          key,
        );
      } else {
        if (actor.role === 'practitioner' && !current.called_at)
          throw new RuleViolation('transition');
        await tx.query(
          'UPDATE appointments SET arrival_id=NULL,arrived_at=NULL,called_at=NULL WHERE clinic=$1 AND id=$2',
          key,
        );
      }
      await audit(tx, actor, 'room.' + action.kind, id);
      return { arrivalId: action.arrivalId };
    });
  }
}

@ApiTags('Consultation room')
@Controller()
export class RoomController {
  constructor(private readonly room: ConsultationRoom) {}
  @Get('consultation-room')
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: [RoomEntry] })
  list(@Current() actor: Actor, @Req() req: SessionRequest) {
    return this.room.list(actor, !!req.currentSession && portalRole(req) === actor.role);
  }

  @Post('appointments/:id/scribe-consent')
  @HttpCode(204)
  @ApiCookieAuth()
  @Roles('patient', 'practitioner')
  @ApiNoContentResponse({ description: 'Visit choice recorded or already current.' })
  @ApiConflictResponse({ description: 'Stale arrival, closed visit or invalid transition.' })
  consent(
    @Current() actor: Actor,
    @Req() req: SessionRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConsentChoice,
  ) {
    if (!req.currentSession || portalRole(req) !== actor.role)
      throw new UnauthorizedException();
    return this.room.consent(actor, id, body);
  }

  @Post('appointments/:id/check-in')
  @Roles('patient')
  @ApiCreatedResponse({ type: Arrival })
  checkIn(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CheckIn,
  ) {
    return this.room.change(actor, id, {
      kind: 'check-in',
      expectedVersion: body.expectedVersion,
    });
  }

  @Post('appointments/:id/call')
  @Roles('practitioner')
  @Needs('consult')
  @ApiCreatedResponse({ type: Arrival })
  call(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() body: Arrival) {
    return this.room.change(actor, id, { kind: 'call', arrivalId: body.arrivalId });
  }

  @Post('appointments/:id/leave')
  @Roles('patient', 'practitioner')
  @ApiCreatedResponse({ type: Arrival })
  leave(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Arrival,
  ) {
    return this.room.change(actor, id, { kind: 'leave', arrivalId: body.arrivalId });
  }
}
