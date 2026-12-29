import { useState, type FormEvent } from 'react';
import { Alert, Button, TextField } from '@careflow/ui';
import { ArrowRight, Eye, EyeOff } from 'lucide-react';
import { clinicFromUrl, startOidc, login, register, type Clinic } from './identity';

type Problems = { name?: string; handle?: string; password?: string; form?: string };

export function Credentials({
  clinician,
  support = false,
  oidc = false,
  google = false,
  signup = false,
  notice,
  signedIn,
}: {
  clinician: boolean;
  support?: boolean;
  oidc?: boolean;
  google?: boolean;
  signup?: boolean;
  notice?: string;
  signedIn: (clinic?: Clinic) => void;
}) {
  const [create, setCreate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [visible, reveal] = useState(false);
  const [problems, show] = useState<Problems>({});
  const [message, setMessage] = useState(notice);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (oidc) {
      setBusy(true);
      try {
        await startOidc(google);
      } catch {
        show({ form: 'Unable to start sign-in. Try again.' });
        setBusy(false);
      }
      return;
    }
    const form = event.currentTarget;
    const values = new FormData(form);
    const name = String(values.get('name') ?? '').trim();
    const handle = String(values.get('handle') ?? '').trim();
    const password = String(values.get('password') ?? '');
    const errors: Problems = {};
    if (create && !name) errors.name = 'Enter a display name.';
    if (clinician && !/^(doctor|second|dr_[a-z0-9_]{2,40})$/.test(handle))
      errors.handle = 'Enter your clinic-issued username.';
    if (support && !['admin', 'desk'].includes(handle))
      errors.handle = 'Use the desk or admin account for this clinic.';
    if (!clinician && !support && !/^p_[a-z0-9_]{2,40}$/.test(handle))
      errors.handle = 'Start with p_ and add 2–40 lowercase letters, numbers or underscores.';
    if (!password || (create && [...password].length < 12))
      errors.password = create ? 'Use at least 12 characters.' : 'Enter your password.';
    setMessage(undefined);
    show(errors);
    const [first] = Object.keys(errors);
    if (first) {
      form.querySelector<HTMLInputElement>('[name="' + first + '"]')?.focus();
      return;
    }
    setBusy(true);
    try {
      if (create) {
        const status = await register({ name, handle, password });
        if (status === 409) {
          show({ handle: 'That username is taken. Sign in or choose another.' });
          return;
        }
        if (status !== 204) {
          show({ form: 'Could not create your account. Check your details and try again.' });
          return;
        }
        signedIn();
        return;
      }
      const { status, clinic } = await login({ handle, password });
      if (status === 201 || status === 202) {
        signedIn(status === 202 ? undefined : (clinic ?? clinicFromUrl()));
        return;
      }
      show({
        form:
          status === 401 || status === 403
            ? 'Check your username and password.'
            : 'Sign-in is unavailable. Please try again.',
      });
    } catch {
      show({
        form: create
          ? 'Could not confirm registration. Try signing in before registering again.'
          : 'Could not reach CareFlow. Check your connection and try again.',
      });
    } finally {
      reveal(false);
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={submit} aria-busy={busy}>
      <h1 className="cf-heading">{create ? 'Create account' : 'Sign in'}</h1>
      {message && <Alert>{message}</Alert>}
      {problems.form && <Alert tone="danger">{problems.form}</Alert>}
      {oidc ? (
        <>
          {signup && (
            <p>
              New to CareFlow? Sign in first, then confirm your display name to create a patient
              profile.
            </p>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? 'Please wait…' : google ? 'Continue with Google' : 'Continue with Auth0'}
          </Button>
        </>
      ) : (
        <>
          {create && (
            <TextField
              name="name"
              label="Display name"
              autoComplete="name"
              maxLength={80}
              required
              placeholder="Jamie Davis"
              disabled={busy}
              error={problems.name}
            />
          )}
          <TextField
            name="handle"
            label={
              support
                ? 'Support username'
                : clinician
                  ? 'Clinician username'
                  : 'Patient username'
            }
            placeholder={support ? 'desk' : clinician ? 'dr_lee' : 'p_jamie'}
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="username"
            maxLength={clinician ? 43 : 42}
            required
            disabled={busy}
            hint={
              create
                ? 'Start with p_ and add 2–40 lowercase letters, numbers or underscores.'
                : undefined
            }
            error={problems.handle}
          />
          <div className="password">
            <TextField
              key={String(create)}
              name="password"
              type={visible ? 'text' : 'password'}
              label="Password"
              autoComplete={create ? 'new-password' : 'current-password'}
              maxLength={128}
              required
              disabled={busy}
              hint={create ? 'Use 12–128 characters.' : undefined}
              error={problems.password}
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label={visible ? 'Hide password' : 'Show password'}
              disabled={busy}
              onClick={() => reveal(!visible)}
            >
              {visible ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
            </Button>
          </div>
          <Button type="submit" disabled={busy}>
            {busy ? 'Please wait…' : create ? 'Create account' : 'Sign in'}
            <ArrowRight size={18} aria-hidden />
          </Button>
          {!clinician && !support && (
            <div className="switch-form">
              {create ? 'Already registered?' : 'New to CareFlow?'}
              <button
                disabled={busy}
                type="button"
                onClick={() => {
                  setCreate(!create);
                  show({});
                  reveal(false);
                  setMessage(undefined);
                }}
              >
                {create ? 'Sign in' : 'Create account'}
              </button>
            </div>
          )}
        </>
      )}
    </form>
  );
}
