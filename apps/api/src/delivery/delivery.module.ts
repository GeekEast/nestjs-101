import { Controller, Get, Module, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Current, Roles } from '../access/access';
import { Actor } from '../appointments/domain';
import { DataSource } from 'typeorm';
import type { Fact } from '@careflow/contracts';
import { Breaker, CircuitOpen } from './breaker';
import { ConfigurableModuleClass } from './options';
import { OutboxRelay } from './relay';

@ApiTags('Patient activity')
@Controller('me')
export class TimelineController {
  constructor(
    private readonly db: DataSource,
    private readonly breaker: Breaker,
  ) {}
  @Get('timeline')
  @Roles('patient')
  async list(@Current() actor: Actor) {
    try {
      return await this.breaker.run(() => this.read(actor));
    } catch (error) {
      throw new ServiceUnavailableException(
        error instanceof CircuitOpen ? 'circuit_open' : 'timeline_unavailable',
      );
    }
  }
  private async read(actor: Actor) {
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

@Module({ providers: [OutboxRelay] })
export class DeliveryModule extends ConfigurableModuleClass {}
