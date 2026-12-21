import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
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
  ) {}

  async onApplicationBootstrap() {
    // Older local databases already published these facts to the retired projection.
    // Only the local lab can rebuild receipts this way. Cloud delivery requires SQS.
    await this.db.query(`INSERT INTO activity_inbox(event_id)
      SELECT event_id FROM outbox WHERE sent_at IS NOT NULL
      ON CONFLICT DO NOTHING`);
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
    // Local delivery has one transaction boundary and no network handoff.
    const [, count] = await this.db.query(
      `
      WITH batch AS (
        SELECT event_id FROM outbox WHERE sent_at IS NULL
        ORDER BY seq LIMIT $1 FOR UPDATE SKIP LOCKED
      ), receipts AS (
        INSERT INTO activity_inbox(event_id) SELECT event_id FROM batch
        ON CONFLICT DO NOTHING
      )
      UPDATE outbox SET sent_at=now() FROM batch WHERE outbox.event_id=batch.event_id`,
      [this.config.batchSize],
    );
    return count as number;
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.inFlight;
  }
}
