import { Body, Controller, Get, Post, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ApiExcludeController } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { Current, Needs, Public, Roles } from '../access/access';
import { Actor, RuleViolation } from '../appointments/domain';
import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { BookAppointment } from '../appointments/handlers';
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

export class JoinWaitingList {
  constructor(readonly actor: Actor) {}
}
export class MatchWaitingTicket {
  constructor(
    readonly actor: Actor,
    readonly slotId: string,
  ) {}
}
@Controller('waiting-room')
export class CloudWaiting {
  constructor(private readonly commands: CommandBus) {}

  @Post('join')
  @Roles('patient')
  async join(@Current() actor: Actor) {
    return this.commands.execute(new JoinWaitingList(actor));
  }

  @Post('match')
  @Needs('consult')
  async match(@Current() actor: Actor, @Body() input: MoveInput) {
    return this.commands.execute(new MatchWaitingTicket(actor, input.slotId));
  }
}
@CommandHandler(JoinWaitingList)
export class JoinWaitingListHandler implements ICommandHandler<JoinWaitingList> {
  constructor(private readonly db: DataSource) {}
  async execute({ actor }: JoinWaitingList) {
    const [ticket] = await this.db.query(
      `INSERT INTO waiting_tickets(clinic,patient_id,id) VALUES ($1,$2,$3)
       ON CONFLICT(clinic,patient_id) DO UPDATE SET patient_id=EXCLUDED.patient_id
       RETURNING id AS "ticketId",patient_id AS "patientId"`,
      [actor.clinic, actor.id, randomUUID()],
    );
    return ticket;
  }
}
@CommandHandler(MatchWaitingTicket)
export class MatchWaitingTicketHandler implements ICommandHandler<MatchWaitingTicket> {
  constructor(
    private readonly db: DataSource,
    private readonly commands: CommandBus,
  ) {}
  async execute({ actor, slotId }: MatchWaitingTicket) {
    const [ticket] = await this.db.query(
      'SELECT id,patient_id FROM waiting_tickets WHERE clinic=$1 ORDER BY seq LIMIT 1',
      [actor.clinic],
    );
    if (!ticket) throw new RuleViolation('missing');
    return this.commands.execute(
      new BookAppointment(actor, { slotId, patientId: ticket.patient_id, ticketId: ticket.id }),
    );
  }
}
