import { useState } from 'react';
import type { components } from '@careflow/api-client';
import { Badge, Button } from '@careflow/ui';

type Entry = components['schemas']['RoomEntry'];
type Turn = components['schemas']['TranscriptTurn'];
const speakerName = { patient: 'Patient', practitioner: 'Clinician' };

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

export function VisitNotes({
  entry,
  disabled,
  remaining,
  append,
}: {
  entry: Entry;
  disabled: boolean;
  remaining: number;
  append: (text: string) => Promise<boolean>;
}) {
  const [review, setReview] = useState<string>();
  const [added, setAdded] = useState(false);
  const turns = entry.turns ?? [];
  if (entry.localConsent !== 'granted' || entry.scribeStatus !== 'listening' || !entry.turns)
    return null;
  const current = [...turns.slice(-6), ...(entry.partial ?? [])];
  const prepare = () => {
    setReview(
      [highlights(turns, 'patient'), highlights(turns, 'practitioner')]
        .filter(Boolean)
        .join('\n\n'),
    );
    setAdded(false);
  };
  return (
    <section aria-label="AI notes workspace" className="scribe-workspace">
      <div className="room-actions">
        <h3>Live transcript</h3>
        <Badge>English</Badge>
      </div>
      <p>Labels follow the microphone. Check who spoke, names, numbers and medical terms.</p>
      {!current.length ? (
        <p>Waiting for speech…</p>
      ) : (
        <ol aria-label="Latest speech">
          {current.map(({ speaker, text }, i) => (
            <li key={i}>
              <strong>{speakerName[speaker]}</strong> {text}
              {i >= Math.min(turns.length, 6) ? '…' : ''}
            </li>
          ))}
        </ol>
      )}
      <p>
        Drafts select up to three finished statements per microphone from the last 240. Review
        before ending video.
      </p>
      {review === undefined ? (
        <Button disabled={disabled || !turns.length} variant="secondary" onClick={prepare}>
          Create draft
        </Button>
      ) : (
        <>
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
            rows={7}
            onChange={(e) => setReview(e.target.value)}
          />
          {review.trim().length > remaining && (
            <p role="alert">
              Shorten the draft to fit your internal notes ({Math.max(remaining, 0)} characters
              available).
            </p>
          )}
          <div className="room-actions">
            <Button
              disabled={disabled || !review.trim() || review.trim().length > remaining}
              onClick={async () => {
                setAdded(await append(review.trim()));
                setReview(undefined);
              }}
            >
              Add to internal notes
            </Button>
            <Button variant="secondary" onClick={() => setReview(undefined)}>
              Discard draft
            </Button>
          </div>
        </>
      )}
      {added && <p role="status">Added to internal notes. Review and save below.</p>}
    </section>
  );
}
