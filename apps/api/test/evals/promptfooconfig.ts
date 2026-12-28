import { golden } from './golden';
import { noteRequest, soap } from '../../src/care/note-templates';

const live = process.env.CAREFLOW_EVAL_LIVE === 'yes';
const candidate = process.env.CAREFLOW_EVAL_MODEL;
const faults = process.env.CAREFLOW_EVAL_FAULTS === 'yes';
if (live && faults) throw Error('Choose either live evaluation or offline controls');
const split = process.env.CAREFLOW_EVAL_SPLIT ?? 'development';
if (split !== 'development' && split !== 'holdout') throw Error('Unknown evaluation split');
if (live && !process.env.CAREFLOW_EVAL_KEY) throw Error('Missing evaluation key');
const baseline = noteRequest(soap, []).model;
if (live && candidate && (!/^[a-zA-Z0-9._-]{1,80}$/.test(candidate) || candidate === baseline))
  throw Error('Choose a distinct candidate model ID');

const provider = (mode: string, label: string) => ({
  id: 'file://./provider.js',
  label,
  config: { mode },
});
export = {
  description: 'CareFlow synthetic note checks - ' + split,
  sharing: false,
  prompts: ['{{caseId}}'],
  providers: live
    ? [provider('baseline', baseline), ...(candidate ? [provider('candidate', candidate)] : [])]
    : [
        provider('control', 'Offline reference'),
        ...(faults ? [provider('fault', 'Deliberate error')] : []),
      ],
  tests: golden
    .filter((s) => s.split === split)
    .map((s) => ({
      description: s.id,
      vars: { caseId: s.id },
      assert: [{ type: 'equals', value: 'PASS' }],
    })),
};
