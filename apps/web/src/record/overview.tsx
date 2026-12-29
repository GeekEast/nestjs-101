import { Link } from 'react-router';
import { Alert, Button, Dialog } from '@careflow/ui';
import { Plus, ArrowRight, History, ClipboardList, Pill, ShieldAlert } from 'lucide-react';
import type { components } from '@careflow/api-client';
import { clinics } from '../portal-core/identity';
import { words, categories, kinds, type FormState } from './entry-form';
import { Attribution, Visit, when, type Entry } from './timeline';
export type Overview = components['schemas']['RecordOverview'];
const icons = { allergy: ShieldAlert, condition: ClipboardList, medication: Pill };
export function allergyLabel(record: Overview) {
  const names = record.items
    .filter((x) => x.kind === 'allergy' && x.status === 'active')
    .map(
      (x) =>
        x.label +
        (x.severity === 'severe' ? ' (severe)' : '') +
        (x.verification === 'reported' ? ' (reported)' : ''),
    );
  const shared = record.shared
    .filter((x) => x.kind === 'allergy')
    .map((x) => x.label + (x.severity === 'severe' ? ' (severe, shared)' : ' (shared)'));
  if (names.length || shared.length) return 'Allergies · ' + [...names, ...shared].join(', ');
  if (record.allergyStatus === 'none-known') return 'No known allergies';
  return 'Allergies not yet reviewed';
}

export function Summary({
  record,
  edit,
  history,
  review,
  busy,
}: {
  record: Overview;
  edit?: (state: FormState) => void;
  history: (entry?: Entry) => void;
  review: () => void;
  busy: boolean;
}) {
  return (
    <div className="mr-overview">
      {record.shared.length > 0 && (
        <section className="mr-section">
          <h3>Shared from {clinics[record.clinic === 'north' ? 'south' : 'north']}</h3>
          <p>Read only · active and confirmed at the other clinic</p>
          {record.shared.map((item, i) => (
            <div key={i} className="mr-line">
              <div>
                <h4>
                  {item.label} · {words(item.kind)}
                </h4>
                <p>
                  {[item.detail, item.severity, when(item.recordedAt)]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
            </div>
          ))}
        </section>
      )}
      {kinds.map((kind) => {
        const Icon = icons[kind];
        const items = record.items.filter(
          (x) => x.kind === kind && x.status !== 'entered-in-error',
        );
        const active = items.filter((i) => i.status === 'active'),
          past = items.filter((i) => i.status !== 'active');
        const row = (item: Entry) => (
          <div key={item.entryId} className="mr-line">
            <div>
              <h4>{item.label}</h4>
              <p className="mr-status">
                {[item.status, item.verification, item.severity && item.severity + ' severity']
                  .map((x) => x && words(x))
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {item.detail && <p>{item.detail}</p>}
              <Attribution item={item} />
            </div>
            <div className="mr-buttons">
              {edit && (
                <Button
                  variant="ghost"
                  disabled={busy}
                  aria-label={'Edit ' + item.label}
                  onClick={() => edit({ kind, previous: item })}
                >
                  Edit
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon"
                disabled={busy}
                aria-label={'History of ' + item.label}
                onClick={() => history(item)}
              >
                <History size={17} aria-hidden />
              </Button>
            </div>
          </div>
        );
        return (
          <section className="mr-section" key={kind}>
            <div className="mr-row">
              <h3>
                <Icon size={19} aria-hidden />
                {categories[kind]}
              </h3>
              {edit && (
                <Button variant="ghost" disabled={busy} onClick={() => edit({ kind })}>
                  <Plus size={16} aria-hidden />
                  Add {kind}
                </Button>
              )}
            </div>
            {active.map(row)}
            {!active.length && (
              <p>
                {kind === 'allergy'
                  ? record.allergyStatus === 'none-known'
                    ? 'No known allergies at this clinic.'
                    : 'Allergy status has not been confirmed.'
                  : kind === 'condition'
                    ? 'No active conditions recorded.'
                    : 'No current medications recorded.'}
              </p>
            )}
            {kind === 'allergy' && edit && !active.length && (
              <Dialog
                key={record.allergyRevision}
                title="Review allergy status"
                description={
                  record.allergyStatus === 'unknown'
                    ? 'Confirm that you checked with the patient. Missing information does not rule out allergies.'
                    : 'Return this clinic’s allergy status to unreviewed.'
                }
                trigger={
                  <Button disabled={busy} variant="secondary">
                    {record.allergyStatus === 'unknown'
                      ? 'Review allergies'
                      : 'Reset to unknown'}
                  </Button>
                }
                confirm={
                  record.allergyStatus === 'unknown'
                    ? 'Confirm no known allergies'
                    : 'Reset allergy status'
                }
                cancel="Cancel"
                onConfirm={review}
              >
                <p>The review is visible to the patient immediately.</p>
              </Dialog>
            )}
            {past.length > 0 && (
              <details>
                <summary>
                  Previous {categories[kind].toLowerCase()} ({past.length})
                </summary>
                {past.map(row)}
              </details>
            )}
          </section>
        );
      })}
      <section className="mr-section">
        <div className="mr-row">
          <h3>Recent consultations</h3>
          <Button disabled={busy} variant="ghost" onClick={() => history()}>
            View timeline <ArrowRight size={15} aria-hidden />
          </Button>
        </div>
        {!record.recent.length && <p>No completed consultations at this clinic.</p>}
        {record.recent.map((item) => (
          <Visit key={item.entryId} item={item} />
        ))}
      </section>
    </div>
  );
}

export function SharingSettings({
  serviceFirst,
  record,
  change,
  busy,
}: {
  serviceFirst: boolean;
  record: Overview;
  change: () => void;
  busy: boolean;
}) {
  const destination = clinics[record.clinic === 'north' ? 'south' : 'north'];
  if (serviceFirst && !record.linked)
    return (
      <section className="mr-sharing">
        <h3 className="cf-heading">Clinic access</h3>
        <p>
          Your record at {clinics[record.clinic]} stays private. To visit another clinic, open
          All services and locations on the booking page. Sharing remains off until you choose
          to enable it.
        </p>
        <Link to={'/patient?clinic=' + record.clinic + '&view=book'}>Find care</Link>
      </section>
    );
  const action = !record.linked
    ? 'Join ' + destination
    : record.sharing
      ? 'Stop sharing'
      : 'Share with ' + destination;
  return (
    <section className="mr-sharing">
      <h3 className="cf-heading">Clinic access</h3>
      <p>Signed in at {clinics[record.clinic]}. Your records stay separate at each clinic.</p>
      <div className="mr-section">
        <h4>{destination}</h4>
        {!record.linked ? (
          <p>
            Join using your current name and sign-in details. This creates an empty record.
            Existing accounts cannot be merged here.
          </p>
        ) : (
          <>
            <p>
              Use the clinic name in the header to switch between clinics available to your
              account.
            </p>
            <Alert tone={record.sharing ? 'success' : 'neutral'}>
              {record.sharing ? 'Sharing is on' : 'Sharing is off'}
            </Alert>
            <p>
              Sharing lets your treating clinician at {destination} read your active, confirmed
              allergies, conditions and medications during a consultation. This includes future
              confirmations until you stop sharing.
            </p>
            <p>
              Visit summaries, private notes and change history stay here. Sharing in the other
              direction is a separate choice.
            </p>
          </>
        )}
        <Dialog
          key={action + record.sharingRevision}
          title={action + '?'}
          description={
            !record.linked
              ? 'You will stay signed in here. Joining does not share health information.'
              : record.sharing
                ? 'This stops future access. Information already seen cannot be recalled.'
                : 'Allow read-only access to current and future active, confirmed entries during your care at ' +
                  destination +
                  ' until you revoke it.'
          }
          trigger={
            <Button variant={record.sharing ? 'secondary' : 'primary'} disabled={busy}>
              {action}
            </Button>
          }
          confirm={action}
          cancel="Cancel"
          onConfirm={change}
        >
          <p>
            {clinics[record.clinic]} → {destination}
          </p>
        </Dialog>
      </div>
    </section>
  );
}
