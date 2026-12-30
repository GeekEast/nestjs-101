import { request, type RequestOptions } from 'node:https';
import type { Notice } from './timing';

const titles: Record<Notice | 'recall', string> = {
  recall: 'Time to book a follow-up',
  booked: 'Appointment confirmed',
  rescheduled: 'Appointment rescheduled',
  cancelled: 'Appointment cancelled',
  day: 'Appointment reminder',
  soon: 'Your appointment is coming up',
};
const tag = (id: string) => 'cf-' + id;

export function envelope(id: string, patient: string, kind: Notice | 'recall', startsAt: Date) {
  const time = new Intl.DateTimeFormat('en-AU', {
    dateStyle: 'full',
    timeStyle: 'long',
    timeZone: 'Australia/Sydney',
  }).format(startsAt);
  const title = titles[kind];
  const detail =
    kind === 'recall'
      ? 'Open My visits to review the suggested dates. No time has been reserved.'
      : (kind === 'cancelled' ? 'Cancelled time' : 'Appointment time') + ' (Sydney): ' + time;
  const footer = 'Sign in to CareFlow for the latest details. This is a simulated email.';
  return {
    From: { Email: 'careflow@example.invalid' },
    To: [{ Email: patient + '@example.invalid' }],
    Tags: [tag(id)],
    Subject: title,
    Text: [title, detail, footer].join('\n\n'),
    HTML: `<h1>${title}</h1><p>${detail}</p><p>${footer}</p>`,
  };
}

type Transport = (path: string, body?: string) => Promise<Response>;

export function privateMailpit(options: RequestOptions) {
  return delivery(
    (path, body) =>
      new Promise((resolve, reject) => {
        const req = request(
          {
            ...options,
            path: '/api/v1' + path,
            method: body ? 'POST' : 'GET',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(3500),
          },
          (res) => {
            const parts: Buffer[] = [];
            res.on('data', (chunk: Buffer) => parts.push(chunk));
            res.on('error', reject);
            res.on('end', () =>
              resolve(new Response(Buffer.concat(parts), { status: res.statusCode })),
            );
          },
        );
        req.on('error', reject);
        req.end(body);
      }),
  );
}

export const mailpit = delivery((path, body) =>
  fetch('http://127.0.0.1:8025/api/v1' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(3500),
    redirect: 'error',
  }),
);

function delivery(send: Transport) {
  return {
    async found(id: string) {
      const response = await send('/search?query=tag%3A' + tag(id));
      if (!response.ok) throw Error('Capture lookup unavailable');
      const { messages } = (await response.json()) as { messages: { Tags?: string[] }[] };
      return messages.some((m) => m.Tags?.includes(tag(id)));
    },
    async send(message: ReturnType<typeof envelope>) {
      const result = await send('/send', JSON.stringify(message));
      if (!result.ok || !((await result.json()) as { ID?: string }).ID)
        throw Error('Unconfirmed capture');
    },
  };
}
