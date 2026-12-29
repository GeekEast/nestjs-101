import {
  CommandBus,
  QueryBus,
  CommandHandler,
  QueryHandler,
  ICommandHandler,
  IQueryHandler,
} from '@nestjs/cqrs';
import {
  Body,
  ServiceUnavailableException,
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
import {
  IsIn,
  IsInt,
  IsUUID,
  Matches,
  Min,
  IsObject,
  ValidateNested,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';
import { TranscriptReview, reviewedTurns } from './transcript-review';
import { NoteWriter } from './note-writer';
import { PersonalTemplates, templateIdPattern } from './personal-templates';
import { systemTemplates } from './template-library';
import { fillTemplate, personalTemplate } from './note-templates';
import { CareLocation } from '../catalogue';
import {
  Scribe,
  roomNotice,
  roomNotices,
  type RoomNotice,
  openWindow,
  statuses,
  type Speaker,
} from '../video/scribe';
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
const notices = ['demo-v1', 'local-v1', 'oak-astra-v1', ...roomNotices] as const;
class ConsentChoice extends Arrival {
  @ApiProperty({ enum: [...consentActions] })
  @IsIn(consentActions)
  action!: (typeof consentActions)[number];
  @ApiProperty({ enum: [...notices] })
  @IsIn(notices)
  notice!: (typeof notices)[number];
}
const transitions = {
  request: ['unrequested', 'requested'],
  grant: ['requested', 'granted'],
  decline: ['requested', 'declined'],
  withdraw: ['granted', 'withdrawn'],
} as const;

class DraftRequest extends Arrival {
  @ApiPropertyOptional({ type: TranscriptReview })
  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => TranscriptReview)
  review?: TranscriptReview;
  @ApiProperty({ example: 'soap-v1' })
  @Matches(templateIdPattern)
  templateId!: string;
}
class TranscriptTurn {
  @ApiPropertyOptional({ enum: ['patient', 'practitioner'] }) reviewedRole?:
    'patient' | 'practitioner';
  @ApiPropertyOptional() originalText?: string;
  @ApiPropertyOptional({
    description: 'Temporary voice label within one microphone publication. Not an identity.',
  })
  voice?: string;
  @ApiProperty({ enum: ['patient', 'practitioner'] }) speaker!: Exclude<Speaker, 'room'>;
  @ApiProperty() text!: string;
}
// Keep the previous role-labelled response contract intact for older video clients.
class RoomTurn {
  @ApiPropertyOptional({ enum: ['patient', 'practitioner'] }) reviewedRole?:
    'patient' | 'practitioner';
  @ApiPropertyOptional() originalText?: string;
  @ApiProperty({ enum: ['room'] }) speaker!: 'room';
  @ApiPropertyOptional() voice?: string;
  @ApiProperty() text!: string;
}
class DraftSection {
  @ApiPropertyOptional({ type: [RoomTurn] }) roomSources?: RoomTurn[];
  @ApiProperty() heading!: string;
  @ApiProperty() text!: string;
  @ApiProperty({ type: [TranscriptTurn] }) sources!: TranscriptTurn[];
}
class NoteDraft {
  @ApiPropertyOptional() content?: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: [DraftSection] }) sections!: DraftSection[];
}
class TemplateOption {
  @ApiPropertyOptional() outline?: string;
  @ApiPropertyOptional() fields?: number;
  @ApiPropertyOptional() system?: boolean;
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
}
class RoomEntry extends Arrival {
  @ApiPropertyOptional({
    minimum: 0,
    description: 'Number of older final statements outside the available clinician window.',
  })
  transcriptOffset?: number;
  @ApiPropertyOptional({ type: [RoomTurn] }) roomTurns?: RoomTurn[];
  @ApiPropertyOptional({ type: [RoomTurn] }) roomPartial?: RoomTurn[];
  @ApiPropertyOptional({ type: CareLocation }) location?: CareLocation;
  @ApiPropertyOptional({ enum: [...roomNotices] }) roomNotice?: RoomNotice;
  @ApiPropertyOptional({ enum: [...consentStates] }) roomConsent?: ConsentState;
  @ApiPropertyOptional({ enum: ['ready', 'open', 'ended'] }) roomMic?:
    'ready' | 'open' | 'ended';
  @ApiPropertyOptional() defaultTemplateId?: string;
  @ApiPropertyOptional({ type: [TemplateOption] }) noteTemplates?: TemplateOption[];
  @ApiPropertyOptional({
    enum: [...consentStates],
    description: 'This visit only. Speechmatics AU audio processing and OpenAI drafting.',
  })
  providerConsent?: ConsentState;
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
    private readonly writer: NoteWriter,
    private readonly templates: PersonalTemplates,
  ) {}
  private get column() {
    if (this.settings.providers) return 'scribe_provider_v1';
    return this.settings.scribe ? 'scribe_local_v1' : 'scribe_demo_v1';
  }
  private get eligible() {
    // A shared microphone must not even open before the patient decides.
    return (
      openWindow +
      (roomNotice(this.settings)
        ? " AND (a.terms->>'mode'='in_person' OR a.video_started_at IS NOT NULL)"
        : " AND a.terms->>'mode'='video'")
    );
  }
  private transcript(id: string, arrival: string, clinician: boolean, shared: boolean) {
    const speech = this.scribe.read(id, arrival, clinician);
    if (!shared) return speech;
    return {
      scribeStatus: speech.scribeStatus,
      transcriptOffset: speech.transcriptOffset,
      roomTurns: speech.turns,
      roomPartial: speech.partial,
    };
  }
  async list(actor: Actor, portalSession: boolean) {
    const patient = actor.role === 'patient';
    const rows: (RoomEntry & {
      handle: string;
      site: CareLocation | null;
      started: boolean;
      ended: boolean;
    })[] = await this.db.query(
      `
     SELECT a.id,a.arrival_id AS "arrivalId",a."startsAt",a.arrived_at AS "arrivedAt",m.name,m.handle,
       CASE WHEN a.terms->>'mode'='in_person' THEN a.terms->'location' END AS site,
       a.video_started_at IS NOT NULL AS started,
       (a.video_ended_at IS NOT NULL OR a.video_started_at<=now()-interval '60 minutes') AS ended,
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
    const options =
      portalSession &&
      actor.role === 'practitioner' &&
      actor.claims.includes('consult') &&
      rows.some((row) => row.phase === 'in_progress')
        ? [...systemTemplates, ...(await this.templates.list(actor)).map(personalTemplate)].map(
            (t) => ({
              id: t.id,
              title: t.title,
              outline: fillTemplate(t),
              fields: t.sections.length,
              system: systemTemplates.includes(t),
            }),
          )
        : undefined;
    const defaultTemplateId = options ? await this.templates.preferred(actor) : undefined;
    return rows.map(
      ({
        handle,
        reason,
        intakeRevision,
        prescription,
        video,
        scribeConsent,
        site,
        started,
        ended,
        ...row
      }) => ({
        ...(site
          ? {
              location: site,
              ...(roomNotice(this.settings) && row.phase === 'in_progress' && portalSession
                ? {
                    roomMic: ended
                      ? ('ended' as const)
                      : started
                        ? ('open' as const)
                        : ('ready' as const),
                    roomNotice: roomNotice(this.settings),
                    roomConsent: scribeConsent ?? undefined,
                  }
                : {}),
            }
          : scribeConsent
            ? this.settings.providers
              ? { providerConsent: scribeConsent }
              : this.settings.scribe
                ? { localConsent: scribeConsent }
                : { scribeConsent }
            : {}),
        ...(options && row.phase === 'in_progress'
          ? { noteTemplates: options, defaultTemplateId }
          : {}),
        ...(started && this.settings.scribe && scribeConsent === 'granted'
          ? this.transcript(
              row.id,
              row.arrivalId,
              !patient && actor.claims.includes('consult'),
              !!site,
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

    const changed = await this.db.transaction(async (tx) => {
      // Serialize decisions with video end and visit completion. Only a retry of
      // the current result is safe. Never revive a declined or withdrawn choice.
      const [row] = await tx.query(
        `SELECT a.arrival_id,a.terms->>'mode' AS mode,coalesce(a.${this.column},'unrequested') AS state
        FROM appointments a WHERE a.clinic=$1 AND a.id=$2 AND a."${request ? 'doctorId' : 'patientId'}"=$3 FOR UPDATE`,
        [actor.clinic, id, actor.id],
      );
      if (!row) throw new NotFoundException();
      const notice =
        row.mode === 'in_person'
          ? roomNotice(this.settings)
          : this.settings.providers
            ? 'oak-astra-v1'
            : this.settings.scribe
              ? 'local-v1'
              : 'demo-v1';
      if (choice.notice !== notice) throw new ConflictException('Refresh the notice');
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
      if (row.mode === 'in_person' && to === 'withdrawn')
        await tx.query(
          'UPDATE appointments SET video_ended_at=now() WHERE clinic=$1 AND id=$2 AND video_id IS NOT NULL',
          [actor.clinic, id],
        );
      await audit(tx, actor, 'scribe.' + choice.notice + '.' + to, id);
      return true;
    });
    if (this.settings.scribe && to === 'withdrawn') this.scribe.stop(id, choice.arrivalId);
    if (
      this.settings.scribe &&
      changed &&
      to === 'granted' &&
      !choice.notice.startsWith('room-')
    )
      await this.scribe.start(id, choice.arrivalId);
  }
  async draft(actor: Actor, id: string, body: DraftRequest) {
    if (
      !this.settings.providers ||
      actor.role !== 'practitioner' ||
      !actor.claims.includes('consult')
    )
      throw new ForbiddenException();
    const template = await this.templates.resolve(actor, body.templateId);
    if (!template.sections.length)
      throw new ConflictException('Select a template with AI instructions');
    const params = [actor.clinic, id, actor.id, body.arrivalId];
    const scope = `a.clinic=$1 AND a.id=$2 AND a."doctorId"=$3 AND a.arrival_id=$4
      AND a.scribe_provider_v1='granted' AND a.video_started_at IS NOT NULL AND ${openWindow}`;
    const allowed = async () => {
      const [active] = await this.db.query(
        'SELECT 1 FROM appointments a WHERE ' + scope,
        params,
      );
      if (!active) throw new ConflictException('Review the current consent');
    };
    await allowed();
    const speech = this.scribe.read(id, body.arrivalId, true);
    if (speech.scribeStatus !== 'listening' || !speech.turns?.length)
      throw new ConflictException('Wait for a finished turn');
    const turns = reviewedTurns(speech.turns, speech.transcriptOffset, body.review);
    // The UPDATE serializes attempts across replicas, without holding a lock during inference.
    const [rows] = await this.db.query(
      `UPDATE appointments a SET note_requested_at=clock_timestamp()
      WHERE ${scope} AND (note_requested_at IS NULL OR note_requested_at < clock_timestamp()-interval '15 seconds') RETURNING id`,
      params,
    );
    if (!rows.length) throw new ConflictException('Wait before drafting again');
    const abort = new AbortController();
    const timer = setInterval(() => void allowed().catch(() => abort.abort()), 1000);
    try {
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(25000)]);
      const sections = await this.writer.draft(template, turns, signal).catch(() => {
        throw new ServiceUnavailableException('Draft unavailable. Continue with manual notes.');
      });
      await allowed();
      await this.templates.resolve(actor, body.templateId);
      if (
        signal.aborted ||
        this.scribe.read(id, body.arrivalId, false).scribeStatus !== 'listening'
      )
        throw new ConflictException('Speech session closed');
      return {
        title: template.title,
        ...(template.layout ? { content: fillTemplate(template, sections) } : {}),
        sections:
          speech.turns[0].speaker === 'room'
            ? sections.map((section) => ({
                ...section,
                sources: [],
                roomSources: section.sources,
              }))
            : sections,
      };
    } finally {
      clearInterval(timer);
    }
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
        if (
          actor.role !== 'patient' &&
          (appointment.terms?.mode !== 'in_person' ||
            Math.abs(+appointment.startsAt - Date.now()) >= 30 * 60_000)
        )
          throw new RuleViolation('transition');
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
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
  ) {}
  @Get('consultation-room')
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: [RoomEntry] })
  list(@Current() actor: Actor, @Req() req: SessionRequest) {
    return this.queries.execute(
      new ListRoomEntries(actor, !!req.currentSession && portalRole(req) === actor.role),
    );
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
    return this.commands.execute(new ChangeScribeConsent(actor, id, body));
  }

  @Post('appointments/:id/note-drafts')
  @HttpCode(200)
  @ApiCookieAuth()
  @Roles('practitioner')
  @Needs('consult')
  @ApiOkResponse({ type: NoteDraft })
  @ApiConflictResponse({ description: 'Speech unavailable or draft requested too recently.' })
  draft(
    @Current() actor: Actor,
    @Req() req: SessionRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DraftRequest,
  ) {
    if (!req.currentSession || portalRole(req) !== 'practitioner')
      throw new UnauthorizedException();
    return this.commands.execute(new DraftConsultationNote(actor, id, body));
  }

  @Post('appointments/:id/check-in')
  @Roles('patient')
  @ApiCreatedResponse({ type: Arrival })
  checkIn(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CheckIn,
  ) {
    return this.commands.execute(new CheckInVisit(actor, id, body.expectedVersion));
  }

  @Post('appointments/:id/call')
  @Roles('practitioner')
  @Needs('consult')
  @ApiCreatedResponse({ type: Arrival })
  call(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() body: Arrival) {
    return this.commands.execute(new CallPatient(actor, id, body.arrivalId));
  }

  @Post('appointments/:id/leave')
  @Roles('patient', 'practitioner')
  @ApiCreatedResponse({ type: Arrival })
  leave(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Arrival,
  ) {
    return this.commands.execute(new LeaveRoom(actor, id, body.arrivalId));
  }
}

export class CheckInVisit {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly expectedVersion: number,
  ) {}
}
@CommandHandler(CheckInVisit)
export class CheckInVisitHandler implements ICommandHandler<CheckInVisit> {
  constructor(private readonly room: ConsultationRoom) {}
  execute({ actor, id, expectedVersion }: CheckInVisit) {
    return this.room.change(actor, id, { kind: 'check-in', expectedVersion });
  }
}

export class CallPatient {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly arrivalId: string,
  ) {}
}
@CommandHandler(CallPatient)
export class CallPatientHandler implements ICommandHandler<CallPatient> {
  constructor(private readonly room: ConsultationRoom) {}
  execute({ actor, id, arrivalId }: CallPatient) {
    return this.room.change(actor, id, { kind: 'call', arrivalId });
  }
}

export class LeaveRoom {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly arrivalId: string,
  ) {}
}
@CommandHandler(LeaveRoom)
export class LeaveRoomHandler implements ICommandHandler<LeaveRoom> {
  constructor(private readonly room: ConsultationRoom) {}
  execute({ actor, id, arrivalId }: LeaveRoom) {
    return this.room.change(actor, id, { kind: 'leave', arrivalId });
  }
}

export class ChangeScribeConsent {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly choice: ConsentChoice,
  ) {}
}
@CommandHandler(ChangeScribeConsent)
export class ChangeScribeConsentHandler implements ICommandHandler<ChangeScribeConsent> {
  constructor(private readonly room: ConsultationRoom) {}
  execute({ actor, id, choice }: ChangeScribeConsent) {
    return this.room.consent(actor, id, choice);
  }
}

export class DraftConsultationNote {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly input: DraftRequest,
  ) {}
}
@CommandHandler(DraftConsultationNote)
export class DraftConsultationNoteHandler implements ICommandHandler<DraftConsultationNote> {
  constructor(private readonly room: ConsultationRoom) {}
  execute({ actor, id, input }: DraftConsultationNote) {
    return this.room.draft(actor, id, input);
  }
}

export class ListRoomEntries {
  constructor(
    readonly actor: Actor,
    readonly portalSession: boolean,
  ) {}
}
@QueryHandler(ListRoomEntries)
export class ListRoomEntriesHandler implements IQueryHandler<ListRoomEntries> {
  constructor(private readonly room: ConsultationRoom) {}
  execute({ actor, portalSession }: ListRoomEntries) {
    return this.room.list(actor, portalSession);
  }
}
export const roomHandlers = [
  CheckInVisitHandler,
  CallPatientHandler,
  LeaveRoomHandler,
  ChangeScribeConsentHandler,
  DraftConsultationNoteHandler,
  ListRoomEntriesHandler,
];
