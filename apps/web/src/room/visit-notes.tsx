import { useState, useEffect, useRef } from 'react';
import type { components } from '@careflow/api-client';
import { Badge, Button, SelectField } from '@careflow/ui';

type Entry = components['schemas']['RoomEntry'];
type Turn = components['schemas']['TranscriptTurn'] | components['schemas']['RoomTurn'];
type Draft = components['schemas']['NoteDraft'];

function label(turn: Turn, provider: boolean) {
  const name = speakerName[turn.speaker];
  if (!provider) return name;
  return name + ' mic' + (turn.voice ? ' · ' + turn.voice : '');
}
const speakerName = { room: 'Room', patient: 'Patient', practitioner: 'Clinician' };

// Extract complete utterances with TextRank. Keep the original words and order,
// including negations. A recognizer error still needs clinician correction.
function highlights(turns: Turn[], speaker: Turn['speaker']) {
  const lines = [...new Set(turns.filter((t) => t.speaker === speaker).map((t) => t.text))];
  const words = lines.map((text) => new Set(text.match(/[a-z']+/gi)));
  const graph = words.map((a, i) =>
    words.map((b, j) =>
      i === j
        ? 0
        : [...a].filter((x) => b.has(x)).length / Math.sqrt(Math.max(1, a.size * b.size)),
    ),
  );
  const sum = graph.map((row) => row.reduce((n, x) => n + x, 0));
  let scores = lines.map(() => 1);
  for (let i = 0; i < 12; i++)
    scores = graph.map(
      (row) => 0.15 + 0.85 * row.reduce((s, w, j) => s + (w * scores[j]) / (sum[j] || 1), 0),
    );
  const selected = lines
    .map((_, i) => i)
    .sort((a, b) => scores[b] - scores[a])
    .slice(0, 3)
    .sort((a, b) => a - b);
  return selected.length
    ? [
        speakerName[speaker] + ' (selected speech)',
        ...selected.map((i) => '• ' + lines[i]),
      ].join('\n')
    : '';
}

type Format = NonNullable<Entry['noteTemplates']>[number];
function TemplatePicker({
  list,
  id,
  select,
  disabled,
  stale,
}: {
  list: Format[];
  id: string;
  select: (id: string) => void;
  disabled: boolean;
  stale: boolean;
}) {
  const groups = [
    { label: 'My templates', items: list.filter((t) => !t.system && t.id !== 'soap-v1') },
    { label: 'System templates', items: list.filter((t) => t.system || t.id === 'soap-v1') },
  ];
  return (
    <SelectField
      label="Note template"
      value={id}
      hint="For this visit only. Applies to manual and AI notes."
      disabled={disabled}
      onChange={(e) => select(e.target.value)}
      error={stale ? 'This template changed. Choose a current version.' : undefined}
    >
      {stale && (
        <option value={id} disabled>
          Unavailable
        </option>
      )}
      {groups.map(
        ({ label, items }) =>
          items.length > 0 && (
            <optgroup key={label} label={label}>
              {items.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                  {t.system ? ' · System' : ''}
                </option>
              ))}
            </optgroup>
          ),
      )}
    </SelectField>
  );
}

type ManualProps = { notes: string; insert: (value: string) => void };
function ManualOutline({
  selected,
  disabled,
  notes,
  insert,
}: ManualProps & { selected: Format; disabled: boolean }) {
  const outline = selected.outline;
  const next = [notes, outline].filter(Boolean).join('\n\n');
  return (
    <details>
      <summary>Insert note template</summary>
      <p className="template-outline">{outline}</p>
      <p>Add the template without AI. Fill any blanks before saving.</p>
      {next.length > 20000 && <p role="alert">Not enough space for this template.</p>}
      <div className="room-actions">
        <Button
          variant="secondary"
          disabled={disabled || !outline || next.length > 20000}
          onClick={() => {
            insert(next);
            document.getElementById('room-notes')?.focus();
          }}
        >
          Insert {selected.title}
        </Button>
      </div>
    </details>
  );
}

export function VisitNotes({
  templateId,
  select,
  notes,
  insert,
  entry,
  disabled,
  remaining,
  append,
  generate,
}: ManualProps & {
  templateId: string;
  select: (id: string) => void;
  generate: (templateId: string, signal: AbortSignal) => Promise<Draft>;
  entry: Entry;
  disabled: boolean;
  remaining: number;
  append: (text: string) => Promise<boolean>;
}) {
  const [review, setReview] = useState<string>();
  const [added, setAdded] = useState(false);
  const [evidence, setEvidence] = useState<Draft>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const currentRequest = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => currentRequest.current?.abort(), []);
  const cloud = !!entry.providerConsent || entry.roomNotice === 'room-oak-astra-v1';
  const shared = !!entry.roomNotice;
  const list = entry.noteTemplates ?? [];
  const template = list.find((t) => t.id === templateId);
  const stale = !template && (list.length > 0 || templateId !== 'soap-v1');
  const picker =
    list.length > 0 || stale ? (
      <div className="template-picker">
        <TemplatePicker
          list={list}
          id={templateId}
          select={select}
          stale={stale}
          disabled={disabled || pending || review !== undefined}
        />
        {template?.outline && review === undefined && (
          <ManualOutline
            selected={template}
            disabled={disabled || pending}
            notes={notes}
            insert={insert}
          />
        )}
      </div>
    ) : null;
  const personal = template && template.id !== 'soap-v1';
  const turns = entry.roomTurns ?? entry.turns;
  if (
    (entry.roomConsent ?? entry.providerConsent ?? entry.localConsent) !== 'granted' ||
    entry.scribeStatus !== 'listening' ||
    !turns
  )
    return picker;
  const current = [...turns.slice(-6), ...(entry.roomPartial ?? entry.partial ?? [])];
  const prepare = async () => {
    setAdded(false);
    if (cloud) {
      if (currentRequest.current || !template) return;
      const controller = new AbortController();
      currentRequest.current = controller;
      setPending(true);
      setFailed(false);
      try {
        const draft = await generate(
          template.id,
          AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
        );
        if (controller.signal.aborted) return;
        setEvidence(draft);
        setReview(
          draft.content ?? draft.sections.map((s) => s.heading + '\n' + s.text).join('\n\n'),
        );
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        currentRequest.current = undefined;
        setPending(false);
      }
      return;
    }
    if (personal && template.outline) {
      const speech = shared
        ? [highlights(turns, 'room')]
        : [highlights(turns, 'patient'), highlights(turns, 'practitioner')];
      setReview([...speech.filter(Boolean), template.outline].join('\n\n'));
      return;
    }
    if (shared) {
      setReview(
        [highlights(turns, 'room'), 'Subjective', 'Objective', 'Assessment', 'Plan'].join(
          '\n\n',
        ),
      );
      return;
    }
    setReview(
      [highlights(turns, 'patient'), highlights(turns, 'practitioner')]
        .filter(Boolean)
        .join('\n\n'),
    );
    setAdded(false);
  };
  return (
    <>
      {picker}
      <section aria-label="AI notes workspace" className="scribe-workspace">
        <div className="room-actions">
          <h3>Live transcript</h3>
          <Badge>{cloud ? 'Speechmatics AU' : 'English'}</Badge>
        </div>
        <p>
          {cloud
            ? 'Voice numbers are local to each microphone connection. They do not identify people.'
            : shared
              ? 'One room microphone. Local transcription cannot distinguish speakers.'
              : 'Labels follow the microphone.'}{' '}
          Check who spoke, names, numbers and medical terms.
        </p>
        {!current.length ? (
          <p>Waiting for speech…</p>
        ) : (
          <ol aria-label="Latest speech">
            {current.map((turn, i) => (
              <li key={i}>
                <strong>{label(turn, cloud)}</strong> {turn.text}
                {i >= Math.min(turns.length, 6) ? '…' : ''}
              </li>
            ))}
          </ol>
        )}
        <p>
          {cloud && template?.fields === 0 && !review
            ? 'This manual template has no AI instructions. Choose another template for a generated draft.'
            : cloud
              ? `Drafting sends up to 240 recent speech segments${personal ? ' and template instructions' : ''} to OpenAI. Review the result before ending ${shared ? 'AI notes' : 'video'}.`
              : shared || personal
                ? 'Use selected speech to fill out your worksheet. Check who said each statement and remove the excerpts before saving.'
                : 'Drafts select up to three finished statements per microphone from the last 240. Review before ending video.'}
        </p>
        {failed && (
          <p role="alert">
            Draft unavailable. Check consent and retry in 15 seconds, or write notes manually.
          </p>
        )}
        {review === undefined ? (
          cloud && template?.fields === 0 ? null : (
            <Button
              disabled={disabled || pending || stale || !turns.length || (cloud && !template)}
              variant="secondary"
              onClick={() => void prepare()}
            >
              {pending
                ? 'Preparing draft…'
                : cloud
                  ? `Create ${template?.title ?? 'note'} draft`
                  : shared || personal
                    ? `Prepare ${template?.title ?? 'SOAP'} worksheet`
                    : 'Create draft'}
            </Button>
          )
        ) : (
          <>
            {evidence && (
              <details>
                <summary>Check {evidence.title} sources</summary>
                <p>
                  These excerpts refer to the original draft. Verify them against the
                  consultation.
                </p>
                {evidence.sections.map((section) => (
                  <div key={section.heading}>
                    <strong>{section.heading}</strong>
                    {!(section.roomSources ?? section.sources).length ? (
                      <p>No supporting speech.</p>
                    ) : (
                      <ul>
                        {(section.roomSources ?? section.sources).map((s, i) => (
                          <li key={i}>
                            {label(s, true)} — {s.text}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </details>
            )}
            <label htmlFor="review-notes">Review draft</label>
            <p id="review-hint">
              Correct errors and remove irrelevant statements. Only reviewed text goes into your
              unsaved internal notes.
            </p>
            <textarea
              id="review-notes"
              aria-describedby="review-hint"
              readOnly={disabled}
              value={review}
              rows={cloud ? 14 : 7}
              onChange={(e) => setReview(e.target.value)}
            />
            {review.trim().length > remaining && (
              <p role="alert">
                Shorten the draft to fit your internal notes ({Math.max(remaining, 0)}{' '}
                characters available).
              </p>
            )}
            <div className="room-actions">
              <Button
                disabled={disabled || !review.trim() || review.trim().length > remaining}
                onClick={async () => {
                  setAdded(await append(review.trim()));
                  setReview(undefined);
                  setEvidence(undefined);
                }}
              >
                Add to internal notes
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setReview(undefined);
                  setEvidence(undefined);
                }}
              >
                Discard draft
              </Button>
            </div>
          </>
        )}
        {added && <p role="status">Added to internal notes. Review and save below.</p>}
      </section>
    </>
  );
}
