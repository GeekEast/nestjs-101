import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { Fact } from '@careflow/contracts';
import { Projection } from '@careflow/activity';
import { MODULE_OPTIONS_TOKEN, RelayOptions } from './options';

@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(OutboxRelay.name);
  private timer?: NodeJS.Timeout;
  private inFlight?: Promise<void>;
  private stopped = false;

  constructor(
    private readonly db: DataSource,
    @Inject(MODULE_OPTIONS_TOKEN) private readonly config: RelayOptions,
    private readonly local: Projection,
  ) {}

  onApplicationBootstrap() {
    this.schedule(0);
  }

  private schedule(delay: number) {
    if (!this.stopped)
      this.timer = setTimeout(() => {
        this.inFlight = this.tick()
          .then((count) => this.schedule(count ? 10 : this.config.pollMs))
          .catch(async () => {
            this.log.warn('Relay unavailable. Retrying pending events in 2s.');
            this.schedule(2000);
          });
      }, delay);
  }

  private async tick() {
    const rows: { payload: Fact }[] = await this.db.query(
      `
      SELECT e.payload FROM outbox o JOIN facts e ON e.id = o.event_id
      WHERE o.sent_at IS NULL ORDER BY o.seq LIMIT $1
    `,
      [this.config.batchSize],
    );
    if (!rows.length) return 0;
    for (const { payload: event } of rows) {
      await this.local.deliver(event);
      // A crash here causes a duplicate. The inbox owns deduplication.
      await this.db.query('UPDATE outbox SET sent_at=now() WHERE event_id=$1', [event.eventId]);
    }
    return rows.length;
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.inFlight;
  }
}
