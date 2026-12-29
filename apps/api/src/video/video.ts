import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  HttpCode,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsUUID, IsIn, ValidateIf } from 'class-validator';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { DataSource } from 'typeorm';
import { Current, Roles, portalRole, type SessionRequest } from '../access/access';
import { Actor } from '../appointments/domain';
import { VideoSessions } from '../access/video-sessions';
import { audit } from '../db/audit';
import { VideoConferencePort } from './conference';
import { SETTINGS, Settings } from '../settings';
import { Scribe, roomNotice, roomNotices, type RoomNotice } from './scribe';

class VideoTicket {
  @ApiPropertyOptional({
    enum: [...roomNotices],
    description: 'Required only for the clinician shared microphone during an in-person visit.',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(roomNotices)
  roomNotice?: RoomNotice;
  @ApiProperty({ format: 'uuid' }) @IsUUID() arrivalId!: string;
}
class VideoCredentials {
  @ApiProperty() serverUrl!: string;
  @ApiProperty() token!: string;
}

const terminalVideo = `(status<>'in_progress' OR video_ended_at IS NOT NULL
  OR video_started_at<=now()-interval '60 minutes')`;

@Injectable()
export class VideoVisits implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(
    private readonly db: DataSource,
    private readonly scribe: Scribe,
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(VideoConferencePort) private readonly media: VideoConferencePort | null,
  ) {}

  // Completion (including from older clients) also terminates media. Keep failed
  // closes discoverable across process restarts without blocking chart writes.
  onModuleInit() {
    if (this.media) this.timer = setInterval(() => void this.sweep(), 15000).unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private async close(room: string) {
    await this.media!.closeRoom(room);
    await this.db.query(
      'UPDATE appointments SET video_closed_at=now() WHERE video_id=$1 AND video_closed_at IS NULL',
      [room],
    );
  }
  async sweep() {
    if (this.running || !this.media) return;
    this.running = true;
    try {
      const pending: { room: string }[] = await this.db.query(`
        SELECT video_id AS room FROM appointments WHERE video_id IS NOT NULL AND video_closed_at IS NULL
        AND ${terminalVideo}
        ORDER BY video_started_at LIMIT 25`);
      for (const { room } of pending)
        await this.close(room).catch(() => console.warn('Video closure pending'));
    } catch {
      console.warn('Video cleanup unavailable');
    } finally {
      this.running = false;
    }
  }

  async authorize(
    actor: Actor,
    id: string,
    arrival: string,
    action: 'join' | 'end' | 'renew' | 'confirm',
    notice?: RoomNotice,
  ) {
    if (!this.media) throw new ServiceUnavailableException('Video disabled');
    if (notice && (actor.role !== 'practitioner' || !actor.claims.includes('consult')))
      throw new ForbiddenException();
    let startListener = false;
    const authorized = await this.db.transaction(async (tx) => {
      const [visit] = await tx.query(
        `
        SELECT status,scribe_local_v1,scribe_provider_v1,arrival_id,terms->>'mode' AS mode,video_id,video_started_at,video_ended_at,
          video_started_at<=now()-interval '60 minutes' AS expired
        FROM appointments WHERE clinic=$1 AND id=$2 AND "${actor.role === 'patient' ? 'patientId' : 'doctorId'}"=$3 FOR UPDATE`,
        [actor.clinic, id, actor.id],
      );
      if (!visit) throw new NotFoundException();
      if (
        visit.status !== 'in_progress' ||
        visit.mode !== (notice ? 'in_person' : 'video') ||
        visit.arrival_id !== arrival
      )
        throw new ConflictException('Not an active video consultation');
      if (
        notice &&
        (notice !== roomNotice(this.settings) ||
          (this.settings.providers ? visit.scribe_provider_v1 : visit.scribe_local_v1) !==
            'granted')
      )
        throw new ConflictException('Shared microphone requires current consent');
      const auditPrefix = notice ? 'room-mic.' : 'video.';
      let room: string = visit.video_id;
      if (action === 'end') {
        if (actor.role !== 'practitioner') throw new ForbiddenException();
        if (!room) throw new ConflictException();
        if (!visit.video_ended_at) {
          await tx.query('UPDATE appointments SET video_ended_at=now() WHERE video_id=$1', [
            room,
          ]);
          await audit(tx, actor, auditPrefix + 'end', id);
        }
      } else {
        if (visit.video_ended_at || visit.expired) throw new ConflictException('Video ended');
        if (!room) {
          if (action !== 'join' || actor.role !== 'practitioner')
            throw new ConflictException('Wait for the clinician');
          room = randomUUID();
          await tx.query('UPDATE appointments SET video_id=$1 WHERE clinic=$2 AND id=$3', [
            room,
            actor.clinic,
            id,
          ]);
        }
        if (!visit.video_started_at) {
          if (action === 'renew' || actor.role !== 'practitioner')
            throw new ConflictException('Wait for the clinician');
          if (action === 'confirm') {
            await tx.query('UPDATE appointments SET video_started_at=now() WHERE video_id=$1', [
              room,
            ]);
            await audit(tx, actor, auditPrefix + 'open', id);
            startListener = !!notice;
          }
        }
        if (action === 'confirm') await audit(tx, actor, auditPrefix + 'credentials', id);
      }
      return room;
    });
    if (startListener) await this.scribe.start(id, arrival);
    return authorized;
  }
  private async reconcileCreation(room: string) {
    // Even a timeout can mean the server recreated an already closed room.
    // Mark it pending before calling LiveKit so a failed close survives restart.
    const [rows] = await this.db.query(
      `UPDATE appointments SET video_closed_at=NULL
       WHERE video_id=$1 AND ${terminalVideo} RETURNING video_id`,
      [room],
    );
    if (rows.length) await this.close(room).catch(() => console.warn('Video closure pending'));
  }

  private async provision(room: string, role: 'practitioner' | 'patient' | 'room') {
    try {
      // Idempotent by name. Only the clinician can restore an empty room.
      if (role !== 'patient') await this.media!.createRoom(room);
      return await this.media!.issueJoinCredentials(room, role);
    } catch {
      throw new ServiceUnavailableException('Video unavailable');
    }
  }

  async join(actor: Actor, id: string, arrival: string, notice?: RoomNotice) {
    if (actor.role !== 'patient' && actor.role !== 'practitioner')
      throw new ForbiddenException();
    const room = await this.authorize(actor, id, arrival, 'join', notice);
    try {
      const credentials = await this.provision(room, notice ? 'room' : actor.role);
      await this.authorize(actor, id, arrival, 'confirm', notice);
      return credentials;
    } catch (error) {
      if (actor.role === 'practitioner') await this.reconcileCreation(room);
      throw error;
    }
  }
  async end(actor: Actor, id: string, arrival: string, notice?: RoomNotice) {
    const room = await this.authorize(actor, id, arrival, 'end', notice);
    this.scribe.stop(id, arrival);
    try {
      await this.close(room);
    } catch {
      throw new ServiceUnavailableException('Video closure pending');
    }
  }
}

@ApiTags('Video')
@ApiCookieAuth('cookie')
@Controller('appointments/:id/video')
export class VideoController {
  constructor(
    private readonly commands: CommandBus,
    private readonly visits: VideoVisits,
    private readonly sessions: VideoSessions,
  ) {}
  private browser(req: SessionRequest) {
    if (!req.currentSession || !portalRole(req)) throw new UnauthorizedException();
  }
  @Post('join')
  @Roles('patient', 'practitioner')
  @ApiCreatedResponse({ type: VideoCredentials })
  join(
    @Current() actor: Actor,
    @Req() req: SessionRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() ticket: VideoTicket,
  ) {
    this.browser(req);
    return this.commands.execute(new JoinVideoVisit(actor, id, ticket));
  }
  @Post('end')
  @HttpCode(204)
  @Roles('practitioner')
  end(
    @Current() actor: Actor,
    @Req() req: SessionRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() ticket: VideoTicket,
  ) {
    this.browser(req);
    return this.commands.execute(new EndVideoVisit(actor, id, ticket));
  }
  @Post('renew')
  @HttpCode(204)
  @Roles('practitioner', 'patient')
  async renew(
    @Current() actor: Actor,
    @Req() req: SessionRequest,
    @Res({ passthrough: true }) res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() ticket: VideoTicket,
  ) {
    this.browser(req);
    const room = await this.visits.authorize(
      actor,
      id,
      ticket.arrivalId,
      'renew',
      ticket.roomNotice,
    );
    await this.sessions.renew(req, res, room);
  }
}

export class JoinVideoVisit {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly ticket: VideoTicket,
  ) {}
}
@CommandHandler(JoinVideoVisit)
export class JoinVideoVisitHandler implements ICommandHandler<JoinVideoVisit> {
  constructor(private readonly visits: VideoVisits) {}
  execute({ actor, id, ticket }: JoinVideoVisit) {
    return this.visits.join(actor, id, ticket.arrivalId, ticket.roomNotice);
  }
}

export class EndVideoVisit {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly ticket: VideoTicket,
  ) {}
}
@CommandHandler(EndVideoVisit)
export class EndVideoVisitHandler implements ICommandHandler<EndVideoVisit> {
  constructor(private readonly visits: VideoVisits) {}
  execute({ actor, id, ticket }: EndVideoVisit) {
    return this.visits.end(actor, id, ticket.arrivalId, ticket.roomNotice);
  }
}
export const videoHandlers = [JoinVideoVisitHandler, EndVideoVisitHandler];
