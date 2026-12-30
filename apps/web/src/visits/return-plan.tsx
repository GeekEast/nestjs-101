import { useState, type ReactNode } from 'react';
import { Alert, Button, Dialog } from '@careflow/ui';
import { MapPin, Video, Pencil, UserRoundCheck, Stethoscope } from 'lucide-react';
import {
  type Plan,
  type Plans,
  type WindowPlan,
  dayKey,
  addDay,
  ReturnDates,
  range,
} from '../portal-core/follow-ups';
import { clinics, type Session } from '../portal-core/identity';

function preset(weeks: number): WindowPlan {
  const day = dayKey();
  return {
    from: addDay(day, weeks * 7 - 2),
    to: addDay(day, weeks * 7 + 2),
    modes: ['video', 'in_person'],
    anyDoctor: false,
  };
}
function valid(p: WindowPlan) {
  return !!p.from && p.from >= dayKey() && p.to >= p.from && p.modes.length > 0;
}
function Fields({
  plan: p,
  set,
  clinic,
  custom = false,
}: {
  plan: WindowPlan;
  set: (v: WindowPlan) => void;
  clinic: Session['clinic'];
  custom?: boolean;
}) {
  const [days, select] = useState(custom ? 0 : 2);
  const options = ['video', 'in_person'] as const;
  return (
    <div className="fu-form">
      <strong>When should the patient return?</strong>
      <div className="fu-choice">
        {[1, 2, 4, 0].map((w) => (
          <button
            key={w}
            aria-pressed={days === w}
            onClick={() => {
              select(w);
              if (w) {
                const { from, to } = preset(w);
                set({ ...p, from, to });
              }
            }}
          >
            {w === 0 ? 'Custom' : w === 1 ? '1 week' : w + ' weeks'}
          </button>
        ))}
      </div>
      {days ? (
        <div className="fu-between">
          <ReturnDates plan={p} />
          <Button variant="ghost" onClick={() => select(0)}>
            <Pencil size={15} />
            Edit
          </Button>
        </div>
      ) : (
        <div className="fu-days">
          {(['from', 'to'] as const).map((k) => (
            <label className="fu-field" key={k}>
              {k === 'from' ? 'From' : 'To'}
              <input
                type="date"
                min={k === 'from' ? dayKey() : p.from}
                value={p[k]}
                onChange={(e) => set({ ...p, [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
      )}
      <div className="fu-service">
        <Stethoscope size={20} />
        <div>
          General consultation<small>{clinics[clinic]} · Sydney time · 30 min</small>
        </div>
      </div>
      <strong>Clinician</strong>
      <div className="fu-choice">
        <button aria-pressed={!p.anyDoctor} onClick={() => set({ ...p, anyDoctor: false })}>
          <UserRoundCheck size={17} /> With me
        </button>
        <button aria-pressed={p.anyDoctor} onClick={() => set({ ...p, anyDoctor: true })}>
          Any eligible clinician
        </button>
      </div>
      <strong>Visit options</strong>
      <div className="fu-line">
        {options.map((m) => (
          <label key={m}>
            <input
              type="checkbox"
              checked={p.modes.includes(m)}
              onChange={(e) =>
                set({
                  ...p,
                  modes: e.target.checked ? [...p.modes, m] : p.modes.filter((o) => o !== m),
                })
              }
            />
            {m === 'video' ? (
              <>
                <Video size={17} /> Video
              </>
            ) : (
              <>
                <MapPin size={17} /> In person
              </>
            )}
          </label>
        ))}
      </div>
      {!valid(p) && (
        <Alert tone="warning">
          {!p.modes.length
            ? 'Choose at least one visit option.'
            : 'Choose a valid date range starting today or later.'}
        </Alert>
      )}
    </div>
  );
}

export function Completion({
  disabled,
  clinic,
  children,
  finish,
}: {
  disabled: boolean;
  clinic: Session['clinic'];
  children: ReactNode;
  finish: (plan?: WindowPlan) => void;
}) {
  const [open, show] = useState(false),
    [requested, request] = useState(false),
    [plan, set] = useState(() => preset(2));
  const [preview, view] = useState(false);
  return (
    <Dialog
      presentation="full"
      open={open}
      onOpenChange={(v) => {
        show(v);
        view(false);
      }}
      trigger={<Button disabled={disabled}>Complete consultation</Button>}
      title="Complete consultation"
      description="Confirming locks this visit, shares the summary and creates a simulated invoice."
    >
      <section className="fu fu-finish">
        <div className="fu-columns">
          <div className="fu-summary">
            <h3 className="cf-heading">For patient</h3>
            {children}
          </div>
          <div className="fu-card">
            <label className="fu-between">
              <span className="cf-heading">Request a follow-up</span>
              <input
                className="fu-switch"
                type="checkbox"
                role="switch"
                checked={requested}
                onChange={(e) => {
                  request(e.target.checked);
                  view(false);
                }}
              />
            </label>
            {requested ? (
              <Fields
                plan={plan}
                set={(v) => {
                  set(v);
                  view(false);
                }}
                clinic={clinic}
              />
            ) : (
              <p className="fu-meta">
                Share written instructions only. No return visit will be requested.
              </p>
            )}
            {requested && preview && valid(plan) && (
              <Alert>
                Book a follow-up at {clinics[clinic]} · {range(plan)} ·{' '}
                {plan.anyDoctor ? 'Any eligible clinician' : 'Your clinician'} ·{' '}
                {plan.modes.map((m) => (m === 'video' ? 'Video' : 'In person')).join(' or ')}
              </Alert>
            )}
          </div>
        </div>
        <div className="fu-end">
          <p className="fu-meta">
            {requested
              ? 'The patient chooses a time. No slot is reserved.'
              : 'No follow-up plan.'}
          </p>
          <div className="fu-line">
            {requested && (
              <Button
                disabled={!valid(plan)}
                variant="secondary"
                onClick={() => view(!preview)}
              >
                {preview ? 'Hide preview' : 'Patient preview'}
              </Button>
            )}
            <Button variant="ghost" onClick={() => show(false)}>
              Keep editing
            </Button>
            <Button
              disabled={disabled || (requested && !valid(plan))}
              onClick={() => {
                show(false);
                finish(requested ? plan : undefined);
              }}
            >
              Yes, complete consultation
            </Button>
          </div>
        </div>
      </section>
    </Dialog>
  );
}

export function ClinicalActions({ plan: p, plans }: { plan: Plan; plans: Plans }) {
  const [open, show] = useState(false);
  const [edit, set] = useState<WindowPlan>({
    from: p.from,
    to: p.to,
    modes: p.modes,
    anyDoctor: p.anyDoctor,
  });
  if (p.state === 'declined')
    return (
      <Dialog
        trigger={
          <Button disabled={plans.busy} variant="secondary">
            Reopen plan
          </Button>
        }
        title="Reopen this follow-up?"
        description="Only reopen if the patient has agreed. They will be able to book again."
        confirm="Patient agreed · reopen"
        cancel="Keep declined"
        onConfirm={() => void plans.update(p, { action: 'reopen' }, 'Follow-up reopened.')}
      >
        <ReturnDates plan={p} />
      </Dialog>
    );
  if (p.state !== 'open') return null;
  return (
    <div className="fu-line">
      <Dialog
        open={open}
        onOpenChange={show}
        presentation="panel"
        trigger={<Button disabled={plans.busy}>Edit plan</Button>}
        title="Update follow-up"
        description={p.patient + ' · Changes will appear in My visits.'}
      >
        <div className="fu">
          <Fields plan={edit} set={set} custom clinic={plans.member.clinic} />
          <Button
            disabled={plans.busy || !valid(edit)}
            onClick={() => {
              show(false);
              void plans.update(p, { action: 'edit', plan: edit }, 'Follow-up updated.');
            }}
          >
            Save changes
          </Button>
        </div>
      </Dialog>
      <Dialog
        trigger={
          <Button disabled={plans.busy} variant="ghost">
            Withdraw
          </Button>
        }
        title="Withdraw follow-up?"
        description="The plan will close and reminders will stop. The original visit stays in history."
        confirm="Withdraw follow-up"
        cancel="Keep plan"
        destructive
        onConfirm={() => void plans.update(p, { action: 'withdraw' }, 'Plan withdrawn.')}
      >
        <strong>{p.patient}</strong>
        <ReturnDates plan={p} />
      </Dialog>
    </div>
  );
}
