const { createRequire } = require('node:module');
const { SQSClient, CreateQueueCommand } = createRequire('/app/dist/src/main.js')('@aws-sdk/client-sqs');
const client = new SQSClient({
  region: process.env.AWS_REGION,
  requestHandler: { httpsAgent: { ca: process.env.CAREFLOW_EMULATOR_CA, servername: 'localhost' } },
});
async function setup() {
  await client.send(new CreateQueueCommand({ QueueName: 'failed' }));
  await client.send(new CreateQueueCommand({
    QueueName: 'activity',
    Attributes: {
      VisibilityTimeout: '3',
      RedrivePolicy: JSON.stringify({
        deadLetterTargetArn: 'arn:aws:sqs:us-west-2:000000000000:failed',
        maxReceiveCount: '3',
      }),
    },
  }));
}
setup().catch(() => { console.error('Preview queue initialization failed'); process.exitCode = 1; });
