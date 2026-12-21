import {
  Inject,
  Optional,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ChannelModel, ConfirmChannel, connect } from 'amqplib';
import { DataSource } from 'typeorm';
import type { Fact } from '@careflow/contracts';
import { Projection } from '@careflow/activity';
import { Channels, queue } from '@careflow/contracts';
import { MODULE_OPTIONS_TOKEN } from './options';

@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(OutboxRelay.name);
  private connection?: ChannelModel;
  private channel?: ConfirmChannel;
  private timer?: NodeJS.Timeout;
  private inFlight?: Promise<void>;
  private stopped = false;

  constructor(
    private readonly db: DataSource,
    @Inject(MODULE_OPTIONS_TOKEN) private readonly config: Channels,
    @Optional() private readonly local?: Projection,
  ) {}

  onApplicationBootstrap() {
    this.schedule(0);
  }

  private schedule(delay: number) {
    if (!this.stopped)
      this.timer = setTimeout(() => {
        this.inFlight = this.tick()
          .then((count) => this.schedule(count ? 10 : 500))
          .catch(async () => {
            this.log.warn('Relay unavailable. Retrying pending events in 2s.');
            await this.disconnect();
            this.schedule(2000);
          });
      }, delay);
  }

  private async publisher() {
    if (this.channel) return this.channel;
    const connection = (this.connection = await connect(this.config.rabbit, { timeout: 1500 }));
    connection.on('error', () => this.log.warn('RabbitMQ connection lost'));
    connection.on('close', () => {
      if (this.connection === connection) this.channel = undefined;
    });
    const channel = await connection.createConfirmChannel();
    channel.on('error', () => this.log.warn('Publish channel failed'));
    await channel.assertQueue(queue(this.config), { durable: true });
    this.channel = channel;
    return channel;
  }

  // A confirm can also acknowledge an unroutable publish. RabbitMQ returns
  // mandatory messages before confirming them. Only one publish is in flight.
  private async publish(channel: ConfirmChannel, event: Fact) {
    let returned = false;
    const onReturn = () => {
      returned = true;
    };
    channel.on('return', onReturn);
    try {
      channel.sendToQueue(queue(this.config), Buffer.from(JSON.stringify(event)), {
        persistent: true,
        mandatory: true,
        messageId: event.eventId,
        contentType: 'application/json',
      });
      await channel.waitForConfirms();
      if (returned) throw new Error('Activity queue unavailable');
    } finally {
      channel.off('return', onReturn);
    }
  }

  // One relay per demo API. Multiple publishers may duplicate work, never dedupe by seq.
  private async tick() {
    const rows: { payload: Fact }[] = await this.db.query(`
      SELECT e.payload FROM outbox o JOIN facts e ON e.id = o.event_id
      WHERE o.sent_at IS NULL ORDER BY o.seq LIMIT 25
    `);
    if (!rows.length) return 0;
    const channel = this.local ? undefined : await this.publisher();
    for (const { payload: event } of rows) {
      if (channel) {
        await this.publish(channel, event);
      } else {
        await this.local!.deliver(event);
      }
      // A crash here causes a duplicate. The inbox owns deduplication.
      await this.db.query('UPDATE outbox SET sent_at=now() WHERE event_id=$1', [event.eventId]);
    }
    return rows.length;
  }

  private async disconnect() {
    this.channel = undefined;
    await this.connection?.close().catch(() => undefined);
    this.connection = undefined;
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.inFlight;
    await this.disconnect();
  }
}
