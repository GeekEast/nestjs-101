import type { Notice } from './timing';

const titles: Record<Notice, string> = {
  booked: 'Appointment confirmed',
  rescheduled: 'Appointment rescheduled',
  cancelled: 'Appointment cancelled',
  day: 'Appointment reminder',
  soon: 'Your appointment is coming up',
};
const base = 'http://127.0.0.1:8025/api/v1';
const tag = (id: string) => 'cf-' + id;

export function envelope(id: string, patient: string, kind: Notice, startsAt: Date) {
  const time = new Intl.DateTimeFormat('en-AU', {
    dateStyle: 'full',
    timeStyle: 'long',
    timeZone: 'Australia/Sydney',
  }).format(startsAt);
  const title = titles[kind];
  const detail =
    (kind === 'cancelled' ? 'Cancelled time' : 'Appointment time') + ' (Sydney): ' + time;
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

export const mailpit = {
  async found(id: string) {
    const response = await fetch(base + '/search?query=tag%3A' + tag(id), {
      signal: AbortSignal.timeout(2500),
      redirect: 'error',
    });
    if (!response.ok) throw Error('Capture lookup unavailable');
    const { messages } = (await response.json()) as { messages: { Tags?: string[] }[] };
    return messages.some((m) => m.Tags?.includes(tag(id)));
  },
  async send(message: ReturnType<typeof envelope>) {
    const result = await fetch(base + '/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(3500),
      redirect: 'error',
    });
    if (!result.ok || !((await result.json()) as { ID?: string }).ID)
      throw Error('Unconfirmed capture');
  },
};
