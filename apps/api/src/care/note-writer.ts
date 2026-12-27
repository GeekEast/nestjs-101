import { Inject, Injectable } from '@nestjs/common';
import { SETTINGS, type Settings } from '../settings';
import { type NoteTemplate, noteRequest, reviewDraft } from './note-templates';
import type { Turn } from '../video/scribe';

@Injectable()
export class NoteWriter {
  constructor(@Inject(SETTINGS) private readonly config: Settings) {}
  async draft(template: NoteTemplate, turns: Turn[], signal: AbortSignal) {
    if (!this.config.providers) throw Error('Provider disabled');
    const result = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + this.config.providers.notes,
      },
      body: JSON.stringify(noteRequest(template, turns)),
    });
    if (!result.ok) throw Error('Draft unavailable');
    const response = (await result.json()) as {
      status: string;
      output: { type: string; content?: { type: string; text: string }[] }[];
    };
    const message = response.output?.find((item) => item.type === 'message')?.content;
    if (
      response.status !== 'completed' ||
      message?.length !== 1 ||
      message[0].type !== 'output_text'
    )
      throw Error('Incomplete draft');
    return reviewDraft(template, turns, JSON.parse(message[0].text));
  }
}
