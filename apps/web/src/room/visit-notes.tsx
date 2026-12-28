import { useState, useEffect, useRef, type RefObject } from 'react';
import type { components } from '@careflow/api-client';
import { AudioLines, Link2 } from 'lucide-react';
import { Badge, Button, SelectField } from '@careflow/ui';

type Entry = components['schemas']['RoomEntry'];
import {
  TranscriptReview,
  selection,
  speakerName,
  label,
  type Turn,
  type RangeReview,
} from './transcript-review';
type Draft = components['schemas']['NoteDraft'];

// Extract complete utterances with TextRank. Keep the original words and order,
// including negations. A recognizer error still needs clinician correction.
function highlights(turns: Turn[], speaker: Turn['speaker']) {
  const lines = [
    ...new Set(
      turns.filter((t) => (t.reviewedRole ?? t.speaker) === speaker).map((t) => t.text),
    ),
  ];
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

function speech(entry: Entry) {
  if (
    (entry.roomConsent ?? entry.providerConsent ?? entry.localConsent) !== 'granted' ||
    entry.scribeStatus !== 'listening'
  )
    return;
  return entry.roomTurns ?? entry.turns;
}

export function LiveTranscript({ entry, compact }: { entry: Entry; compact: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const turns = speech(entry);
  const list = useRef<HTMLOListElement>(null);
  // Follow speech only in the condensed view. Leave a reader's place alone in the full list.
  useEffect(() => {
    const el = list.current;
    if (el && !expanded && el !== document.activeElement) el.scrollTop = el.scrollHeight;
  }, [turns, entry.partial, entry.roomPartial, compact, expanded]);
  if (!turns) return null;
  const cloud = !!entry.providerConsent || entry.roomNotice === 'room-oak-astra-v1';
  const partial = entry.roomPartial ?? entry.partial ?? [];
  const limit = compact ? 1 : 6;
  const current = expanded ? turns : turns.slice(-limit);
  return (
    <div className="clinical-transcript">
      <div className="clinical-row">
        <h2>
          <AudioLines aria-hidden size={21} />
          Live transcript
        </h2>
        {turns.length > limit && (
          <Button
            variant="ghost"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? 'Show less' : 'View all'}
          </Button>
        )}
      </div>
      {(!!entry.transcriptOffset || turns.length >= 200) && (
        <p className="speech-alert" role="status">
          {entry.transcriptOffset
            ? entry.transcriptOffset + ' earlier statements have left the live transcript.'
            : 'Approaching the 240-statement limit.'}{' '}
          Review and add important details to private notes as you go.
        </p>
      )}
      {current.length + partial.length === 0 ? (
        <p>Waiting for speech…</p>
      ) : (
        <ol ref={list} aria-label="Latest speech" tabIndex={0}>
          {[...current, ...partial].map((turn, i) => (
            <li key={i} data-speaker={turn.speaker}>
              <strong>{label(turn, cloud)}</strong> {turn.text}
              {i >= current.length ? '…' : ''}
            </li>
          ))}
        </ol>
      )}
      <p>
        {cloud
          ? 'Voice numbers are local to each microphone connection. They do not identify people.'
          : entry.roomNotice
            ? 'One room microphone. Local transcription cannot distinguish speakers.'
            : 'Labels follow the microphone.'}{' '}
        Check who spoke, names, numbers and medical terms.
      </p>
    </div>
  );
}

function draftText(draft: Draft) {
  return draft.content ?? draft.sections.map((s) => s.heading + '\n' + s.text).join('\n\n');
}

type Section = Draft['sections'][number];
function evidenceHint(section: Section) {
  const sources = section.roomSources ?? section.sources;
  if (!sources.length) return 'No linked speech. Check this section manually.';
  const doses = (text: string) =>
    [...text.toLowerCase().matchAll(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|ml|g|units?)\b/g)].map((m) =>
      m[0].replace(/\s/g, ''),
    );
  const spoken = doses(sources.map((t) => t.text).join(' '));
  if (doses(section.text).some((dose) => !spoken.includes(dose)))
    return 'Check the dose and units. The same numeric dose was not found in the linked speech.';
  const roles = new Set(sources.map((t) => t.reviewedRole).filter(Boolean));
  if (roles.size > 1) return 'Multiple reviewed speakers. Check who said each statement.';
  return '';
}

function PassageEvidence({ draft, review, at }: { draft: Draft; review: string; at?: number }) {
  if (draftText(draft) !== review) return null;
  const matches =
    at === undefined
      ? []
      : draft.sections.filter((s) => {
          const start = review.indexOf(s.text);
          return (
            s.text &&
            start >= 0 &&
            start === review.lastIndexOf(s.text) &&
            start <= at &&
            at <= start + s.text.length
          );
        });
  const hit = matches.length === 1 ? matches[0] : undefined;
  const warnings = draft.sections.filter(
    (s) => evidenceHint(s) && (s.roomSources ?? s.sources).length,
  );
  return (
    <div className="passage" aria-live="polite">
      {warnings.map((s, i) => (
        <p key={i} className="speech-alert">
          {s.heading} · {evidenceHint(s)}
        </p>
      ))}
      {hit ? (
        <>
          <strong>{hit.heading} · Section evidence</strong>
          {!(hit.roomSources ?? hit.sources).length && <p>{evidenceHint(hit)}</p>}
          {(hit.roomSources ?? hit.sources).map((t, i) => (
            <p key={i}>
              <strong>{label(t, true)}</strong>
              {t.text}
              {t.originalText && <span className="captured">Captured · {t.originalText}</span>}
            </p>
          ))}
        </>
      ) : (
        <p>
          Place the cursor in a unique draft passage to see its section’s sources. For repeated
          wording, use the source list above.
        </p>
      )}
    </div>
  );
}

function OriginalSources({
  draft,
  review,
  editor,
}: {
  draft: Draft;
  review: string;
  editor: RefObject<HTMLTextAreaElement | null>;
}) {
  const edited = draftText(draft) !== review;
  return (
    <details className="clinical-sources">
      <summary>Check {draft.title} sources</summary>
      <p>
        {edited
          ? 'The draft has changed. These excerpts support the original wording only.'
          : 'Compare the original draft with the words captured during the visit.'}
      </p>
      {draft.sections.map((section, index) => {
        const sources = section.roomSources ?? section.sources;
        const offset = review.indexOf(section.text);
        const unique =
          !!section.text && offset >= 0 && offset === review.lastIndexOf(section.text);
        return (
          <div key={index}>
            <div className="clinical-row">
              <strong>{section.heading}</strong>
              {!edited && unique && sources.length > 0 && (
                <Button
                  variant="ghost"
                  aria-label={'Find ' + section.heading + ' in draft'}
                  onClick={() => {
                    const area = editor.current;
                    area?.focus();
                    area?.setSelectionRange(offset, offset + section.text.length);
                  }}
                >
                  <Link2 aria-hidden size={16} />
                  Find in draft
                </Button>
              )}
            </div>
            {edited && <p>{section.text}</p>}
            {edited && sources.length > 0 && evidenceHint(section) && (
              <p className="speech-alert">{evidenceHint(section)}</p>
            )}
            {!sources.length ? (
              <p>No supporting speech.</p>
            ) : (
              <ul aria-label={section.heading + ' excerpts'} tabIndex={0}>
                {sources.map((source, i) => (
                  <li key={i}>
                    {label(source, true)} — {source.text}
                    {source.originalText && (
                      <p className="captured">Captured · {source.originalText}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </details>
  );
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
  generate: (templateId: string, signal: AbortSignal, review?: RangeReview) => Promise<Draft>;
  entry: Entry;
  disabled: boolean;
  remaining: number;
  append: (text: string) => Promise<boolean>;
}) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const [review, setReview] = useState<string>();
  const [range, setRange] = useState<RangeReview>();
  const [nextStart, setNextStart] = useState<number>();
  const [focusAt, setFocusAt] = useState<number>();
  const [repeat, setRepeat] = useState(false);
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
  const raw = speech(entry);
  if (!raw) return picker;
  const turns = selection(raw, entry.transcriptOffset, range);
  const offset = entry.transcriptOffset;
  const unseen =
    nextStart !== undefined && offset !== undefined
      ? offset + raw.length - Math.max(nextStart, offset)
      : 0;
  const invalid = !turns.length || turns.some((t) => !t.text.trim());
  const localText = () =>
    [highlights(turns, 'room'), highlights(turns, 'patient'), highlights(turns, 'practitioner')]
      .filter(Boolean)
      .join('\n\n');
  const prepare = async () => {
    if (invalid) return;
    const snapshot =
      range ??
      (offset === undefined ? undefined : { start: offset, count: raw.length, changes: [] });
    setRange(snapshot);
    setFocusAt(undefined);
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
          snapshot,
        );
        if (controller.signal.aborted) return;
        setEvidence(draft);
        setReview(draftText(draft));
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        currentRequest.current = undefined;
        setPending(false);
      }
      return;
    }
    if (personal && template.outline) {
      setReview([localText(), template.outline].join('\n\n'));
      return;
    }
    if (shared) {
      setReview([localText(), 'Subjective', 'Objective', 'Assessment', 'Plan'].join('\n\n'));
      return;
    }
    setReview(localText());
    setAdded(false);
  };
  return (
    <>
      {picker}
      <section aria-label="AI notes workspace" className="scribe-workspace">
        {review === undefined && (
          <>
            <Badge>{cloud ? 'Speechmatics AU' : 'Local English'}</Badge>
            {!range && unseen > 0 && nextStart !== undefined && offset !== undefined && (
              <Button
                variant="secondary"
                disabled={disabled || pending}
                onClick={() =>
                  setRange({ start: Math.max(nextStart, offset), count: unseen, changes: [] })
                }
              >
                Review new speech ({unseen})
              </Button>
            )}
            <TranscriptReview
              turns={raw}
              offset={entry.transcriptOffset}
              range={range}
              update={(next) => {
                setRange(next);
                setFailed(false);
              }}
              cloud={cloud}
              disabled={disabled || pending}
            />
            <p>
              {cloud && template?.fields === 0 && !review
                ? 'This manual template has no AI instructions. Choose another template for a generated draft.'
                : cloud
                  ? `Drafting sends up to 240 recent speech segments${personal ? ' and template instructions' : ''} to OpenAI. Review the result before ending ${shared ? 'AI notes' : 'video'}.`
                  : shared || personal
                    ? 'Use selected speech to fill out your worksheet. Check who said each statement and remove the excerpts before saving.'
                    : 'Drafts select up to three finished statements per microphone from the last 240. Review before ending video.'}
            </p>
          </>
        )}
        {failed && (
          <p role="alert">
            Draft unavailable. Check consent and retry in 15 seconds, or write notes manually.
          </p>
        )}
        {review === undefined ? (
          cloud && template?.fields === 0 ? null : (
            <Button
              disabled={disabled || pending || stale || invalid || (cloud && !template)}
              variant="secondary"
              onClick={() => void prepare()}
            >
              {pending
                ? 'Preparing draft…'
                : repeat && range
                  ? cloud
                    ? 'Regenerate draft'
                    : 'Prepare revised worksheet'
                  : cloud
                    ? `Create ${template?.title ?? 'note'} draft`
                    : shared || personal
                      ? `Prepare ${template?.title ?? 'SOAP'} worksheet`
                      : 'Create draft'}
            </Button>
          )
        ) : (
          <>
            {evidence && <OriginalSources draft={evidence} review={review} editor={editor} />}
            <label htmlFor="review-notes">Review draft</label>
            <p id="review-hint">
              Correct errors and remove irrelevant statements. Only reviewed text goes into your
              unsaved internal notes.
            </p>
            <textarea
              id="review-notes"
              ref={editor}
              aria-describedby="review-hint"
              readOnly={disabled}
              value={review}
              rows={cloud ? 14 : 7}
              onSelect={(event) => setFocusAt(event.currentTarget.selectionStart)}
              onClick={(event) => setFocusAt(event.currentTarget.selectionStart)}
              onChange={(e) => setReview(e.target.value)}
            />
            {evidence && <PassageEvidence draft={evidence} review={review} at={focusAt} />}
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
                  if (!(await append(review.trim()))) {
                    setFailed(true);
                    return;
                  }
                  setNextStart(range ? range.start + range.count : undefined);
                  setAdded(true);
                  setRange(undefined);
                  setRepeat(false);
                  setReview(undefined);
                  setEvidence(undefined);
                }}
              >
                Add to internal notes
              </Button>
              {entry.transcriptOffset !== undefined && (
                <Button
                  variant="secondary"
                  disabled={disabled}
                  onClick={() => {
                    setRange(
                      range ?? {
                        start: entry.transcriptOffset!,
                        count: raw.length,
                        changes: [],
                      },
                    );
                    setRepeat(true);
                    setReview(undefined);
                    setEvidence(undefined);
                    setFailed(false);
                  }}
                >
                  {evidence && draftText(evidence) === review
                    ? 'Revise transcript'
                    : 'Discard draft and revise transcript'}
                </Button>
              )}
              <Button
                variant="secondary"
                onClick={() => {
                  setRepeat(true);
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
