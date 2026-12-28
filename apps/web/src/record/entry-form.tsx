import { useEffect, useRef, useState } from 'react';
import { Alert, Button, SelectField, TextField } from '@careflow/ui';
import { ArrowLeft, Check } from 'lucide-react';
import type { components } from '@careflow/api-client';

type Edit = components['schemas']['EditRecord'];
type Entry = components['schemas']['RecordChange'];
export type Kind = Edit['kind'];
export const categories = {
  allergy: 'Allergies',
  condition: 'Conditions',
  medication: 'Medications',
};
export const kinds: Kind[] = ['allergy', 'condition', 'medication'];
const prompts = {
  allergy: ['Allergen', 'Reaction', 'allergy'],
  condition: ['Condition', 'Clinical context', 'condition'],
  medication: ['Medicine', 'Strength and directions', 'medication'],
};
const statuses = {
  allergy: ['active', 'inactive', 'entered-in-error'],
  condition: ['active', 'inactive', 'resolved', 'entered-in-error'],
  medication: ['active', 'stopped', 'entered-in-error'],
};
export const words = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1).replaceAll('-', ' ');
function Options({ items }: { items: string[] }) {
  return items.map((x) => (
    <option key={x} value={x}>
      {words(x)}
    </option>
  ));
}
export type FormState = { kind: Kind; previous?: Entry };
export function EntryForm({
  kind,
  previous,
  appointmentId,
  save,
  cancel,
  busy,
  error,
}: FormState & {
  appointmentId: string;
  save: (body: Edit) => void;
  cancel: () => void;
  busy: boolean;
  error: string;
}) {
  const [id] = useState(() => previous?.entryId ?? crypto.randomUUID());
  const [status, setStatus] = useState(previous?.status ?? 'active');
  const [verification, setVerification] = useState(previous?.verification ?? 'reported');
  const [name, details, singular] = prompts[kind];
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const invalid = verification === 'refuted' && status === 'active';
  return (
    <form
      className="mr-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (invalid || busy) return;
        const fields = new FormData(e.currentTarget);
        const value = (field: string) => String(fields.get(field) ?? '').trim();
        save({
          entryId: id,
          appointmentId,
          kind,
          expectedRevision: previous?.revision ?? 0,
          label: value('label'),
          detail: value('detail'),
          verification: verification as Edit['verification'],
          source: value('source') as Edit['source'],
          status: status as Edit['status'],
          ...(kind === 'allergy' ? { severity: value('severity') as Edit['severity'] } : {}),
          ...(previous ? { reason: value('reason') } : {}),
        });
      }}
    >
      <Button type="button" variant="ghost" disabled={busy} onClick={cancel}>
        <ArrowLeft size={16} aria-hidden />
        Back to overview
      </Button>
      <h3 ref={title} tabIndex={-1} className="cf-heading">
        {previous ? 'Update' : 'Add'} {singular}
      </h3>
      <p>
        Save directly to the patient’s clinic record. The patient can see these details
        immediately.
      </p>
      <fieldset disabled={busy} className="mr-grid">
        <TextField
          label={name}
          name="label"
          required
          pattern=".*\S.*"
          maxLength={120}
          defaultValue={previous?.label}
        />
        <TextField
          label={details + (kind === 'condition' ? ' (optional)' : '')}
          name="detail"
          required={kind !== 'condition'}
          maxLength={400}
          defaultValue={previous?.detail}
        />
        {kind === 'allergy' && (
          <SelectField
            label="Severity"
            name="severity"
            defaultValue={previous?.severity ?? 'unknown'}
          >
            <Options items={['unknown', 'mild', 'moderate', 'severe']} />
          </SelectField>
        )}
        <SelectField
          label="Reported by"
          name="source"
          defaultValue={previous?.source ?? 'patient'}
        >
          <option value="patient">Patient</option>
          <option value="clinician">Clinician</option>
        </SelectField>
        <SelectField
          label="Clinical status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <Options items={statuses[kind].filter((x) => previous || x !== 'entered-in-error')} />
        </SelectField>
        <SelectField
          label="Verification"
          value={verification}
          onChange={(e) => setVerification(e.target.value)}
          error={invalid ? 'Change the status before refuting this entry.' : undefined}
        >
          <option value="reported">Reported, not verified</option>
          {kind === 'condition' && <option value="provisional">Provisional</option>}
          <option value="confirmed">Confirmed</option>
          <option value="refuted">Refuted</option>
        </SelectField>
        {previous && (
          <TextField name="reason" label="Reason for change" required maxLength={200} />
        )}
      </fieldset>
      {status === 'entered-in-error' && (
        <p>This retires the entry permanently. Its history will remain visible.</p>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="mr-buttons">
        <Button type="submit" disabled={busy || invalid}>
          <Check size={17} aria-hidden />
          {busy ? 'Saving…' : 'Save ' + singular}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={cancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
