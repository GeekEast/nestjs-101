import { useState, type FormEvent } from 'react';
import { Alert, Button, TextField } from '@careflow/ui';
import { clinics, enroll, type Clinic } from '../portal-core/identity';

type Props = {
  clinic: Clinic;
  flow: string;
  signedIn: (clinic: Clinic) => void;
  restart: () => void;
};

export function PatientSetup({ clinic, flow, signedIn, restart }: Props) {
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState<string>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || error) return;
    const form = event.currentTarget;
    const name = String(new FormData(form).get('name') ?? '').trim();
    if (!name) {
      setInvalid(true);
      form.querySelector('input')?.focus();
      return;
    }
    setInvalid(false);
    setBusy(true);
    try {
      const status = await enroll(clinic, { flow, name });
      if (status === 204) {
        signedIn(clinic);
        return;
      }
      if (status === 400) {
        setInvalid(true);
        return;
      }
      setError(
        status === 401 || status === 403
          ? 'This setup is no longer valid. Sign in again to continue.'
          : 'We could not confirm your profile. Sign in again to check.',
      );
    } catch {
      setError(
        'We lost the connection. Sign in again to check whether your profile was created.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form noValidate onSubmit={submit} aria-busy={busy}>
      <h1 className="cf-heading">Create your patient profile</h1>
      {error ? (
        <Alert tone="warning">{error}</Alert>
      ) : (
        <>
          <p>
            You’re joining <strong>{clinics[clinic]}</strong>. Your care team will see this
            name.
          </p>
          <TextField
            name="name"
            label="Display name"
            hint="Use a fictional name for this training clinic."
            autoComplete="off"
            maxLength={80}
            required
            disabled={busy}
            error={invalid ? 'Enter a display name of up to 80 characters.' : undefined}
          />
          <Button type="submit" disabled={busy}>
            {busy ? 'Creating profile…' : 'Create patient profile'}
          </Button>
        </>
      )}
      <Button type="button" variant="secondary" disabled={busy} onClick={restart}>
        Back to sign in
      </Button>
    </form>
  );
}
