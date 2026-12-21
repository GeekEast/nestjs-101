import { Body, Controller, Get, Post, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ApiExcludeController } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import type { Fact } from '@careflow/contracts';
import { Current, Needs, Public, Roles } from '../access/access';
import { Actor, RuleViolation } from '../appointments/domain';
import { Appointments } from '../appointments/port';
import { MoveInput } from '../dto';

export class DrainState {
  draining = false;
}

@ApiExcludeController()
@Controller('health')
export class Health {
  constructor(
    private readonly db: DataSource,
    private readonly state: DrainState,
  ) {}

  @Get('live')
  @Public()
  live() {
    return { status: 'up' };
  }

  @Get('ready')
  @Public()
  async ready() {
    if (this.state.draining) throw new ServiceUnavailableException();
    try {
      await this.db.query('SELECT 1 FROM sessions, activity_inbox LIMIT 0');
    } catch {
      throw new ServiceUnavailableException();
    }
    return { status: 'ready' };
  }
}

@Controller('waiting-room')
export class CloudWaiting {
  constructor(
    private readonly db: DataSource,
    private readonly appointments: Appointments,
  ) {}

  @Post('join')
  @Roles('patient')
  async join(@Current() actor: Actor) {
    const [ticket] = await this.db.query(
      `INSERT INTO waiting_tickets(clinic,patient_id,id) VALUES ($1,$2,$3)
       ON CONFLICT(clinic,patient_id) DO UPDATE SET patient_id=EXCLUDED.patient_id
       RETURNING id AS "ticketId",patient_id AS "patientId"`,
      [actor.clinic, actor.id, randomUUID()],
    );
    return ticket;
  }

  @Post('match')
  @Needs('consult')
  async match(@Current() actor: Actor, @Body() input: MoveInput) {
    const [ticket] = await this.db.query(
      'SELECT id,patient_id FROM waiting_tickets WHERE clinic=$1 ORDER BY seq LIMIT 1',
      [actor.clinic],
    );
    if (!ticket) throw new RuleViolation('missing');
    return this.appointments.commit(actor, {
      kind: 'booked',
      slotId: input.slotId,
      patientId: ticket.patient_id,
      ticketId: ticket.id,
    });
  }
}

@Controller('me')
export class CloudTimeline {
  constructor(private readonly db: DataSource) {}

  @Get('timeline')
  @Roles('patient')
  async list(@Current() actor: Actor) {
    const rows: { payload: Fact }[] = await this.db.query(
      `SELECT f.payload FROM activity_inbox i JOIN facts f ON i.event_id=f.id
       WHERE f.clinic=$1 AND f.payload->>'patientId'=$2
       ORDER BY f.payload->>'at' DESC, f.version DESC, f.id LIMIT 50`,
      [actor.clinic, actor.id],
    );
    return rows.map(
      ({
        payload: { eventId, clinic, patientId, appointmentId, version, kind, at, startsAt },
      }) => ({
        _id: eventId,
        clinic,
        patientId,
        appointmentId,
        version,
        kind,
        at,
        startsAt,
        notification: 'Demo visit ' + kind + ' · ' + startsAt,
      }),
    );
  }
}
