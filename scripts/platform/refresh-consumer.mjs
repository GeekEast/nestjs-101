// Runs under /app/refresh in the digest-pinned API runtime. No application bootstrap.
import { setTimeout as delay } from 'node:timers/promises';

const webhook = 'http://argocd-applicationset-controller.argocd.svc:7000/api/webhook';

// Never forward input to the webhook. A duplicate can only cause another read of main.
export async function deliver(messages, remove, post = globalThis.fetch) {
  const pending = messages.filter((m) => m.Body === 'refresh-main-v1');
  if (pending.length) {
    const response = await post(webhook, {
      method: 'POST',
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json', 'x-github-event': 'push' },
      body: JSON.stringify({
        ref: 'refs/heads/main',
        repository: {
          html_url: 'https://github.com/GeekEast/nestjs-101',
          default_branch: 'main',
        },
      }),
    });
    if (response.status !== 200) throw Error('Refresh unavailable');
    console.log('ApplicationSet refresh accepted', pending.length);
  }
  if (pending.length !== messages.length) console.warn('Discarded an invalid refresh hint');
  for (const message of messages) await remove(message.ReceiptHandle);
}

if (import.meta.main) {
  const { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } =
    await import('@aws-sdk/client-sqs');
  const QueueUrl = process.env.REFRESH_QUEUE;
  if (
    !/^https:\/\/sqs\.ap-southeast-2\.amazonaws\.com\/\d{12}\/careflow-dev-refresh$/.test(
      QueueUrl,
    )
  )
    throw Error('Expected the Dev refresh queue');
  const client = new SQSClient({ region: 'ap-southeast-2', maxAttempts: 2 });
  const remove = (ReceiptHandle) =>
    client.send(new DeleteMessageCommand({ QueueUrl, ReceiptHandle }));
  for (;;) {
    try {
      const batch = await client.send(
        new ReceiveMessageCommand({
          QueueUrl,
          WaitTimeSeconds: 20,
          MaxNumberOfMessages: 10,
        }),
        { abortSignal: globalThis.AbortSignal.timeout(28000) },
      );
      await deliver(batch.Messages ?? [], remove);
    } catch {
      console.warn('Refresh failed. Git polling remains active.');
      await delay(5000);
    }
  }
}
