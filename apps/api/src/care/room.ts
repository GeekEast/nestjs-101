import {
  Body,
  Controller,
  Inject,
  Get,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsInt, IsUUID, Min } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { SETTINGS, Settings } from '../settings';
import { DataSource } from 'typeorm';
import { Current, Needs, Roles } from '../access/access';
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
class RoomEntry extends Arrival {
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
  ) {}
  async list(actor: Actor) {
    const patient = actor.role === 'patient';
    const rows: (RoomEntry & { handle: string })[] = await this.db.query(
      `
     SELECT a.id,a.arrival_id AS "arrivalId",a."startsAt",a.arrived_at AS "arrivedAt",m.name,m.handle,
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
      [actor.clinic, actor.id],
    );
    return rows.map(({ handle, reason, intakeRevision, prescription, video, ...row }) => ({
      ...(video ? { video } : {}),
      ...(prescription ? { prescription } : {}),
      ...(reason ? { reason, intakeRevision } : {}),
      ...row,
      name: patient ? (sampleClinicians.get(handle)?.name ?? row.name) : row.name,
    }));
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
  list(@Current() actor: Actor) {
    return this.room.list(actor);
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
