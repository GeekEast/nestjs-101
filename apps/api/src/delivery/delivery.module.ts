import { Controller, Get, Module, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Current, Roles } from '../access/access';
import { Actor } from '../appointments/domain';
import { Projection, ProjectionModule } from '@careflow/activity';
import { Breaker, CircuitOpen } from './breaker';
import { ConfigurableModuleClass } from './options';
import { OutboxRelay } from './relay';

@ApiTags('Patient activity')
@Controller('me')
class TimelineController {
  constructor(
    private readonly local: Projection,
    private readonly breaker: Breaker,
  ) {}
  @Get('timeline')
  @Roles('patient')
  async list(@Current() actor: Actor) {
    try {
      return await this.breaker.run(() => this.local.read(actor.clinic, actor.id));
    } catch (error) {
      throw new ServiceUnavailableException(
        error instanceof CircuitOpen ? 'circuit_open' : 'timeline_unavailable',
      );
    }
  }
}

@Module({
  imports: [ProjectionModule],
  controllers: [TimelineController],
  providers: [OutboxRelay, { provide: Breaker, useFactory: () => new Breaker() }],
})
export class DeliveryModule extends ConfigurableModuleClass {}
