import { useContext, useState, useEffect } from 'react';
import { createApiClient, type components } from '@careflow/api-client';
import { Alert, Brand, Button, Card, SelectField, Skeleton, TextField } from '@careflow/ui';
import { ArrowRight, LogOut } from 'lucide-react';
import { WorkspaceActions, type Clinic, type Profile } from '../portal-core/identity';
import { fee, titles } from '../booking';
import './service-choices.css';

const api = createApiClient('patient');
type Catalogue = components['schemas']['CareCatalogue'];
type Mode = keyof typeof titles;

export function FirstVisit({
  profile,
  signOut,
  recheck,
}: {
  profile: Profile;
  signOut: () => Promise<void>;
  recheck: () => void;
}) {
  return (
    <div className="care-start">
      <header>
        <Brand />
        <Button variant="ghost" onClick={() => void signOut()}>
          <LogOut size={18} aria-hidden />
          Sign out
        </Button>
      </header>
      <main>
        <h1 className="cf-title">Choose your care</h1>
        <p>
          Welcome, {profile.name}. Start with the service you need, then choose where to have
          your visit.
        </p>
        <Card className="care-options-card">
          <ServiceChoices from={profile.id} workplaces={[]} recheck={recheck} />
        </Card>
      </main>
    </div>
  );
}

export function ServiceChoices({
  from,
  workplaces,
  recheck,
}: {
  from: string;
  workplaces: Clinic[];
  recheck: () => void;
}) {
  const [catalogues, setCatalogues] = useState<Catalogue[]>();
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [service, setService] = useState('');
  const [mode, setMode] = useState<Mode>('video');
  const [search, setSearch] = useState('');
  const [selection, select] = useState('');
  const switchTo = useContext(WorkspaceActions);
  useEffect(() => {
    const controller = new AbortController();
    void api
      .GET('/auth/services', {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      })
      .then(({ response, data }) => {
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          recheck();
          return;
        }
        if (!response.ok || !data) throw Error('Unavailable');
        setCatalogues(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [attempt, recheck]);
  if (error)
    return (
      <>
        <Alert tone="danger">
          We couldn’t confirm your options. Check your current session before trying again.
        </Alert>
        <Button
          onClick={() => {
            setError(false);
            setCatalogues(undefined);
            select('');
            retry(attempt + 1);
            recheck();
          }}
        >
          Refresh options
        </Button>
      </>
    );
  if (!catalogues) return <Skeleton label="Finding services" />;
  const services = [...new Set(catalogues.flatMap((c) => c.services.map((s) => s.name)))];
  const choices = catalogues.flatMap((c) =>
    c.services
      .filter((s) => s.name === (service || services[0]))
      .flatMap((s) => s.options.map((option) => ({ org: c.organization, service: s, option }))),
  );
  const modes = Object.keys(titles).filter((m) =>
    choices.some((c) => c.option.mode === m),
  ) as Mode[];
  const current = modes.includes(mode) ? mode : modes[0];
  const results = choices.filter(
    ({ org, option }) =>
      option.mode === current &&
      (option.mode !== 'in_person' ||
        [org.name, option.location.name, option.location.address]
          .join(' ')
          .toLowerCase()
          .includes(search.trim().toLowerCase())),
  );
  const chosen = results.find((r) => r.option.id === selection);
  if (chosen) {
    const { org, option, service: visit } = chosen;
    const join = !workplaces.includes(org.id);
    return (
      <div className="care-options">
        <h2 className="cf-heading">{org.name}</h2>
        <p>
          {visit.name} · {titles[option.mode]} · {visit.durationMinutes} min ·{' '}
          {fee(visit.feeCents)}
        </p>
        {option.mode === 'in_person' && (
          <p>
            {option.location.name} · {option.location.address}
          </p>
        )}
        <p>
          {join
            ? 'Continuing creates a patient profile at this clinic with your display name. Existing medical records stay private.'
            : 'Continue to your existing patient profile at this clinic.'}{' '}
          You’ll choose a time next. No appointment has been booked.
        </p>
        <Button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await switchTo({
                from,
                clinic: org.id,
                optionId: option.id,
                quote: option.quote,
                join,
              });
            } catch {
              setError(true);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Opening…' : 'Confirm and continue'} <ArrowRight size={18} aria-hidden />
        </Button>
        <Button disabled={busy} variant="secondary" onClick={() => select('')}>
          Back to options
        </Button>
      </div>
    );
  }
  if (!services.length) return <Alert>No services are currently available.</Alert>;
  return (
    <div className="care-options">
      <SelectField
        label="Service"
        value={service || services[0]}
        onChange={(e) => setService(e.target.value)}
      >
        {services.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </SelectField>
      <SelectField
        label="Visit type"
        value={current}
        onChange={(e) => setMode(e.target.value as Mode)}
      >
        {modes.map((m) => (
          <option key={m} value={m}>
            {titles[m]}
          </option>
        ))}
      </SelectField>
      {current === 'in_person' && (
        <TextField
          label="Find a location"
          placeholder="Suburb, postcode or practice"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      <div aria-live="polite">
        {results.length
          ? 'Choose a provider to see appointment times.'
          : 'No matching locations. Try another search.'}
      </div>
      {results.map(({ org, service: s, option }) => (
        <button
          className="care-choice"
          type="button"
          key={option.id}
          onClick={() => select(option.id)}
        >
          <span>
            <strong>{option.mode === 'in_person' ? option.location.name : org.name}</strong>
            {option.mode === 'in_person' && (
              <span>
                {org.name} · {option.location.address}
              </span>
            )}
            <span>
              {s.durationMinutes} min · {fee(s.feeCents)}
            </span>
          </span>
          <ArrowRight size={18} aria-hidden />
        </button>
      ))}
    </div>
  );
}
