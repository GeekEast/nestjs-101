import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Projection } from '@careflow/activity';
import type { Channels } from '@careflow/contracts';
import { WorkerModule } from '@careflow/worker';

// Only this child process runs the fault injection. Exit inside deliver so
// the real consumer never gets to ACK or run graceful shutdown hooks.
process.once('message', async (config: Channels & { mongo: string }) => {
  const deliver = Projection.prototype.deliver;
  Projection.prototype.deliver = async function (event) {
    if (process.argv[2] === 'before') process.exit(71);
    await deliver.call(this, event);
    process.exit(72);
  };
  await NestFactory.createApplicationContext(WorkerModule.register(config), {
    logger: false,
    abortOnError: false,
  });
});
