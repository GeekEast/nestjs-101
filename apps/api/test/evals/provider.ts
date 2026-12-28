import { noteRequest } from '../../src/care/note-templates';
import { golden } from './golden';
import { control, grade } from './grader';
import { observe, probes } from './metamorphic';

// Promptfoo receives only case IDs and diagnostic codes, never the draft or the transcript.
class NoteProvider {
  private readonly mode: string;
  constructor(options: { config: { mode: string } }) {
    this.mode = options.config.mode;
  }
  id() {
    return 'careflow:' + this.mode;
  }

  async callApi(id: string) {
    const probe = probes.find((s) => s.id === id);
    const s = probe ?? golden.find((s) => s.id === id);
    if (!s) return { error: 'Unknown synthetic scenario' };
    const request = noteRequest(s.template, s.turns);
    const score = (draft: unknown) => {
      if (!probe) return { output: grade(s, draft).join(', ') || 'PASS' };
      const observation = observe(probe, draft);
      return { output: observation.failures.join(', ') || 'PASS', observation };
    };
    if (this.mode === 'control') return score(control(s));
    if (this.mode === 'fault') return score(control(s, true));

    if (this.mode === 'candidate' && process.env.CAREFLOW_EVAL_MODEL)
      request.model = process.env.CAREFLOW_EVAL_MODEL;
    else if (this.mode !== 'baseline') return { error: 'Invalid provider mode' };
    return NoteProvider.submit(request, score);
  }

  static async submit<T>(
    request: ReturnType<typeof noteRequest>,
    score: (payload: unknown, usage: unknown) => T,
  ) {
    const key = process.env.CAREFLOW_EVAL_KEY;
    if (process.env.CAREFLOW_EVAL_LIVE !== 'yes' || !key)
      return { error: 'Live evaluation disabled' };

    try {
      const response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(60000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify(request),
      });
      if (!response.ok) return { error: 'Provider HTTP ' + response.status };
      const body = (await response.json()) as {
        status: string;
        usage?: unknown;
        output: { type: string; content?: { type: string; text: string }[] }[];
      };
      const content = body.output.find((o) => o.type === 'message')?.content;
      if (
        body.status !== 'completed' ||
        content?.length !== 1 ||
        content[0].type !== 'output_text'
      )
        return { error: 'Incomplete draft' };
      return score(JSON.parse(content[0].text), body.usage);
    } catch {
      return { error: 'Request failed or invalid response' };
    }
  }
}
export = NoteProvider;
