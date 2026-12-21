import {
  DynamicModule,
  Inject,
  Injectable,
  Logger,
  Module,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { connect as connectNats, NatsConnection } from '@nats-io/transport-node';
import { Channel, ChannelModel, ConsumeMessage, connect } from 'amqplib';
import { setTimeout as sleep } from 'node:timers/promises';
import { validEvent } from './validate';
import { RequestMessage, queue, subject } from '@careflow/contracts';
import { SETTINGS, WorkerSettings } from './settings';
import { Projection, ProjectionModule } from '@careflow/activity';
import { PatientServices, Waiting, waitingSchema } from './waiting';

@Injectable()
export class DeliveryWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(DeliveryWorker.name);
  private rabbit?: ChannelModel;
  private nats?: NatsConnection;
  private retry?: NodeJS.Timeout;
  private stopped = false;

  constructor(
    @Inject(SETTINGS) private readonly config: WorkerSettings,
    private readonly projection: Projection,
    private readonly service: PatientServices,
  ) {}

  async onApplicationBootstrap() {
    await this.consume();
    await this.serve();
  }

  private async consume() {
    try {
      const connection = await connect(this.config.rabbit, { timeout: 2000 });
      if (this.stopped) return void (await connection.close());
      this.rabbit = connection;
      connection.on('error', () => this.log.warn('RabbitMQ offline'));
      connection.once('close', () => {
        if (this.rabbit === connection) {
          this.rabbit = undefined;
          this.reconnect();
        }
      });
      const channel = await connection.createChannel();
      channel.on('error', () => this.log.warn('Consumer channel error'));
      channel.once('close', () => void connection.close().catch(() => undefined));
      await channel.assertQueue(queue(this.config), { durable: true });
      await channel.prefetch(1);
      await channel.consume(
        queue(this.config),
        (msg) => {
          if (!msg) return void channel.close().catch(() => undefined);
          void this.handle(channel, msg).catch(() =>
            this.log.warn('Lost channel before acknowledgement'),
          );
        },
        { noAck: false },
      );
    } catch {
      if (this.rabbit) await this.rabbit.close().catch(() => undefined);
      this.reconnect();
    }
  }

  private reconnect() {
    if (this.stopped) return;
    clearTimeout(this.retry);
    this.retry = setTimeout(() => void this.consume(), 2000);
  }

  private async handle(channel: Channel, msg: ConsumeMessage) {
    let event: unknown;
    try {
      event = JSON.parse(msg.content.toString());
    } catch {
      event = null;
    }
    if (!validEvent(event)) {
      this.log.warn('Discarding invalid v1 event');
      return channel.reject(msg, false);
    }
    try {
      await this.projection.deliver(event);
    } catch {
      this.log.warn('Projection write failed, requeuing');
      await sleep(500);
      return channel.nack(msg, false, true);
    }
    channel.ack(msg);
  }

  private async serve() {
    const nc = (this.nats = await connectNats({
      servers: this.config.nats,
      maxReconnectAttempts: -1,
      waitOnFirstConnect: true,
    }));
    nc.subscribe(subject(this.config), {
      queue: 'careflow-patients',
      callback: (err, msg) => {
        if (err) return;
        try {
          void this.service
            .respond(msg.json<RequestMessage>())
            .then((result) => msg.respond(JSON.stringify({ result })))
            .catch(() => msg.respond(JSON.stringify({ error: true })));
        } catch {
          msg.respond(JSON.stringify({ error: true }));
        }
      },
    });
    await nc.flush();
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.retry);
    await this.rabbit?.close().catch(() => undefined);
    await this.nats?.close();
  }
}

@Module({})
export class WorkerModule {
  static register(config: WorkerSettings): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        MongooseModule.forRoot(config.mongo, { serverSelectionTimeoutMS: 2000 }),
        ProjectionModule,
        MongooseModule.forFeature([{ name: Waiting.name, schema: waitingSchema }]),
      ],
      providers: [{ provide: SETTINGS, useValue: config }, PatientServices, DeliveryWorker],
    };
  }
}
