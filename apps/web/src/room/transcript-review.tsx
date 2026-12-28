import { useState } from 'react';
import type { components } from '@careflow/api-client';
import { Button, SelectField } from '@careflow/ui';
import { PencilLine, RotateCcw } from 'lucide-react';

export type Turn = components['schemas']['TranscriptTurn'] | components['schemas']['RoomTurn'];
export type RangeReview = components['schemas']['TranscriptReview'];
type Change = components['schemas']['TurnCorrection'];
export const speakerName = { room: 'Room', patient: 'Patient', practitioner: 'Clinician' };

export function label(turn: Turn, provider: boolean) {
  const name = speakerName[turn.speaker];
  const source = provider ? name + ' mic' + (turn.voice ? ' · ' + turn.voice : '') : name;
  return turn.reviewedRole
    ? speakerName[turn.reviewedRole] + ' (reviewed) · ' + source
    : source;
}

export function selection(turns: Turn[], offset: number | undefined, range?: RangeReview) {
  if (!range) return turns;
  if (
    offset === undefined ||
    range.start < offset ||
    range.start + range.count > offset + turns.length
  )
    return [];
  const selected = turns.slice(range.start - offset, range.start - offset + range.count);
  return selected.flatMap<Turn>((t, index) => {
    const c = range.changes.find((edit) => edit.index === index);
    if (c?.exclude) return [];
    return [
      {
        ...t,
        reviewedRole: c?.role,
        ...(c?.text !== undefined ? { text: c.text.trim(), originalText: t.text } : {}),
      },
    ];
  });
}

export function TranscriptReview({
  turns,
  offset,
  range,
  update,
  disabled,
  cloud,
}: {
  turns: Turn[];
  offset: number | undefined;
  range?: RangeReview;
  update: (next?: RangeReview) => void;
  disabled: boolean;
  cloud: boolean;
}) {
  const [editing, setEditing] = useState<number>();
  const [confirm, setConfirm] = useState(false);
  if (!range && (!turns.length || offset === undefined)) return null;
  const reset = () => {
    update(undefined);
    setEditing(undefined);
    setConfirm(false);
  };
  if (!range)
    return (
      <Button
        variant="ghost"
        disabled={disabled}
        onClick={() => update({ start: offset!, count: turns.length, changes: [] })}
      >
        <PencilLine size={16} aria-hidden />
        Review transcript
      </Button>
    );
  const start = range.start - (offset ?? 0);
  const newer = turns.length - start - range.count;
  if (offset === undefined || start < 0 || newer < 0)
    return (
      <div className="speech-alert" role="alert">
        The selected speech is no longer available. Review the current transcript before
        drafting.
        <Button variant="ghost" disabled={disabled} onClick={reset}>
          Reset review
        </Button>
      </div>
    );
  const selected = turns.slice(start, start + range.count);
  const count = range.count - range.changes.filter((c) => c.exclude).length;
  const change = (index: number, edit?: Omit<Change, 'index'>) => {
    const changes = range.changes.filter((c) => c.index !== index);
    if (edit && (edit.text !== undefined || edit.role || edit.exclude))
      changes.push({ ...edit, index });
    update({ ...range, changes });
  };
  return (
    <div className="turn-review">
      <div className="clinical-row">
        <strong>Transcript review</strong>
        <span>
          {count} of {range.count} included
        </span>
      </div>
      <p>
        Correct only what was said. Changes apply to this draft. The live transcript stays
        unchanged.
      </p>
      {newer > 0 && (
        <div className="clinical-row">
          <span>{newer} newer statements outside this review</span>
          <Button
            variant="ghost"
            disabled={disabled}
            onClick={() => update({ ...range, count: range.count + newer })}
          >
            Include latest
          </Button>
        </div>
      )}
      <ol aria-label="Review finished speech" tabIndex={0}>
        {selected.map((turn, i) => {
          const c = range.changes.find((x) => x.index === i);
          const n = range.start + i + 1;
          const open = editing === i && !c?.exclude;
          return (
            <li key={n}>
              <div className="clinical-row">
                <strong>
                  #{n} · {label(turn, cloud)}
                </strong>
                <div className="turn-actions">
                  {!c?.exclude && (
                    <Button
                      variant="ghost"
                      disabled={disabled}
                      aria-expanded={open}
                      aria-label={(open ? 'Close statement ' : 'Edit statement ') + n}
                      onClick={() => setEditing(open ? undefined : i)}
                    >
                      {open ? 'Done' : 'Edit'}
                    </Button>
                  )}
                  {c && (
                    <Button
                      variant="ghost"
                      disabled={disabled}
                      aria-label={'Restore statement ' + n}
                      onClick={() => {
                        change(i);
                        setEditing(undefined);
                      }}
                    >
                      <RotateCcw size={15} aria-hidden />
                      Restore
                    </Button>
                  )}
                  {!c?.exclude && (
                    <Button
                      variant="ghost"
                      disabled={disabled}
                      aria-label={'Exclude statement ' + n}
                      onClick={() => {
                        change(i, { exclude: true });
                        setEditing(undefined);
                      }}
                    >
                      Exclude
                    </Button>
                  )}
                </div>
              </div>
              {open ? (
                <>
                  <SelectField
                    label={'Speaker for statement ' + n}
                    disabled={disabled}
                    value={c?.role ?? ''}
                    onChange={(e) =>
                      change(i, { ...c, role: (e.target.value || undefined) as Change['role'] })
                    }
                  >
                    <option value="">Keep original attribution</option>
                    <option value="patient">Patient</option>
                    <option value="practitioner">Clinician</option>
                  </SelectField>
                  <label htmlFor={'speech-' + n}>Statement {n}</label>
                  <textarea
                    id={'speech-' + n}
                    rows={3}
                    maxLength={1024}
                    disabled={disabled}
                    value={c?.text ?? turn.text}
                    onChange={(e) =>
                      change(i, {
                        ...c,
                        text: e.target.value === turn.text ? undefined : e.target.value,
                      })
                    }
                  />
                  {c?.text !== undefined && !c.text.trim() && (
                    <p role="alert">Enter the spoken words or exclude this statement.</p>
                  )}
                </>
              ) : c?.exclude ? (
                <p>Excluded from draft</p>
              ) : (
                <p>
                  {c?.role && <strong>{speakerName[c.role]} · </strong>}
                  {c?.text ?? turn.text}
                </p>
              )}
              {c?.text !== undefined && <p className="captured">Captured · {turn.text}</p>}
            </li>
          );
        })}
      </ol>
      {!count && <p role="alert">Restore at least one statement to prepare a draft.</p>}
      <div className="turn-actions">
        {confirm && (
          <Button variant="ghost" onClick={() => setConfirm(false)}>
            Keep changes
          </Button>
        )}
        <Button
          variant="ghost"
          disabled={disabled}
          onClick={() => (range.changes.length && !confirm ? setConfirm(true) : reset())}
        >
          {confirm ? 'Discard corrections' : 'Use live transcript'}
        </Button>
      </div>
    </div>
  );
}
