import {
  Body,
  Controller,
  Get,
  Inject,
  Injectable,
  Module,
  OnModuleDestroy,
  Optional,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { connect, NatsConnection } from '@nats-io/transport-node';
import { DataSource } from 'typeorm';
import { Current, Needs, Roles } from '../access/access';
import { Actor, RuleViolation } from '../appointments/domain';
import { Appointments } from '../appointments/port';
import { Visit } from '../db/schema';
import { MoveInput } from '../dto';
import { Projection } from '@careflow/activity';
import { Breaker, CircuitOpen } from './breaker';
import { Channels, RequestMessage, subject, Ticket } from '@careflow/contracts';
import { ConfigurableModuleClass, MODULE_OPTIONS_TOKEN } from './options';
import { OutboxRelay } from './relay';

@Injectable()
export class PatientClient implements OnModuleDestroy {
  private connection?: Promise<NatsConnection>;
  private readonly breaker = new Breaker();
  constructor(@Inject(MODULE_OPTIONS_TOKEN) private readonly config: Channels) {}
  async request<T>(query: RequestMessage): Promise<T> {
    try {
      return await this.breaker.run(async () => {
        this.connection ??= connect({
          servers: this.config.nats,
          timeout: 800,
          maxReconnectAttempts: -1,
        }).catch((error) => {
          this.connection = undefined;
          throw error;
        });
        const nc = await this.connection;
        const msg = await nc.request(subject(this.config), JSON.stringify(query), {
          timeout: 800,
        });
        const reply = msg.json<{ result: T } | { error: true }>();
        if ('error' in reply) throw new Error('Patient service failed');
        return reply.result;
      });
    } catch (error) {
      throw new ServiceUnavailableException(
        error instanceof CircuitOpen ? 'circuit_open' : 'patient_service_unavailable',
      );
    }
  }
  async onModuleDestroy() {
    await (await this.connection?.catch(() => undefined))?.close();
  }
}

@ApiTags('Patient activity')
@Controller('me')
class TimelineController {
  constructor(
    private readonly remote: PatientClient,
    @Optional() private readonly local?: Projection,
  ) {}
  @Get('timeline')
  @Roles('patient')
  list(@Current() actor: Actor) {
    return this.local
      ? this.local.read(actor.clinic, actor.id)
      : this.remote.request({ op: 'timeline', clinic: actor.clinic, patientId: actor.id });
  }
}

@ApiTags('Waiting room')
@Controller('waiting-room')
export class WaitingController {
  constructor(
    private readonly remote: PatientClient,
    private readonly appointments: Appointments,
    private readonly db: DataSource,
  ) {}
  @Post('join')
  @Roles('patient')
  join(@Current() actor: Actor) {
    return this.remote.request<Ticket>({
      op: 'join',
      clinic: actor.clinic,
      patientId: actor.id,
    });
  }
  @Post('match')
  @Needs('consult')
  async match(@Current() actor: Actor, @Body() input: MoveInput) {
    const { clinic } = actor;
    const ticket = await this.remote.request<Ticket | null>({ op: 'front', clinic });
    if (!ticket) throw new RuleViolation('missing');
    const { ticketId, patientId } = ticket;
    // PostgreSQL decides the winner. A lost ack leaves the same ticket at the front.
    const existing = await this.db
      .getRepository(Visit)
      .findOneBy({ clinic, id: ticketId, patientId });
    const appointment =
      existing ??
      (await this.appointments.commit(actor, {
        kind: 'booked',
        slotId: input.slotId,
        ticketId,
        patientId,
      }));
    await this.remote.request({ op: 'ack', clinic, ticketId });
    if (appointment.doctorId !== actor.id) throw new RuleViolation('occupied');
    return appointment;
  }
}

@Module({
  controllers: [TimelineController],
  providers: [PatientClient, OutboxRelay],
  exports: [PatientClient],
})
export class DeliveryModule extends ConfigurableModuleClass {}
