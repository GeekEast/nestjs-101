import { DataSource } from 'typeorm';
import { consumeActivity, databaseOptions } from '@careflow/api';
import { ReceiveMessageCommand } from '@aws-sdk/client-sqs';
import { localQueue } from './delivery';

// Kill the process with the receipt outstanding. The emulator owns redelivery.
process.once('message', async ({ database, QueueUrl, id }) => {
  const sqs = localQueue();
  const db = await new DataSource(databaseOptions(database)).initialize();
  const { Messages } = await sqs.send(
    new ReceiveMessageCommand({ QueueUrl, WaitTimeSeconds: 5, VisibilityTimeout: 1 }),
  );
  if (Messages?.[0]?.Body !== id) throw new Error('Expected the same fact');
  if (process.argv[2] === 'before') process.exit(71);
  await consumeActivity(db, id, async () => process.exit(72));
});
