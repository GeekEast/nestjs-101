import { Link } from 'react-router';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { SessionChanged } from '../booking';
import { Alert, Button, Dialog, Skeleton } from '@careflow/ui';
import {
  Bell,
  CalendarCheck,
  CalendarClock,
  CalendarX,
  Check,
  Clock3,
  Mail,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { createApiClient, type components } from '@careflow/api-client';
import type { Session } from '../portal-core/identity';
import { PatientHeading, PatientTools } from '../portal-core/patient-heading';
import './notifications.css';

const api = createApiClient('patient');
type Feed = components['schemas']['NotificationFeed'];
type Preferences = Feed['preferences'];
type Props = { member: Session; checking: boolean; recheck: () => void };
const titles = {
  booked: ['Appointment confirmed', CalendarCheck],
  rescheduled: ['Appointment rescheduled', CalendarClock],
  cancelled: ['Appointment cancelled', CalendarX],
  day: ['Coming up in the next day', Clock3],
  soon: ['Starting soon', Clock3],
  recall: ['Time to book a follow-up', CalendarClock],
} as const;
const mail = {
  off: 'Email off',
  pending: 'Preparing email copy',
  sending: 'Saving demo copy',
  captured: 'Demo copy saved',
  uncertain: 'Email copy unconfirmed',
  skipped: 'Email copy skipped',
};
const stamp = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Australia/Sydney',
});
const visit = new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'full',
  timeStyle: 'short',
  timeZone: 'Australia/Sydney',
});
const headers = (member: Session) => ({ 'x-clinic': member.clinic });
const size = 8;

export function useFeed({ member, checking }: Props, limit: number, offset: number) {
  const client = useQueryClient();
  const { data: feed, isError: failed } = useQuery({
    queryKey: ['notifications', limit, offset],
    enabled: !checking,
    refetchInterval: 15000,
    queryFn: async ({ signal }) => {
      const input = {
        params: { header: headers(member), query: { limit, offset } },
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      };
      const inbox = await api.GET('/notifications/inbox', input);
      const { response, data } =
        inbox.response.status === 404 ? await api.GET('/notifications', input) : inbox;
      if ([401, 403].includes(response.status)) throw new SessionChanged();
      if (!response.ok || !data) throw Error('Could not load notifications');
      return data;
    },
  });
  // Preferences and read receipts also change the header count.
  const refresh = () => client.invalidateQueries({ queryKey: ['notifications'] });
  return { feed, failed, refresh };
}

export function NotificationLink({
  clinic,
  n,
  current,
}: {
  clinic: Session['clinic'];
  n?: number;
  current: boolean;
}) {
  return (
    <Link
      className="patient-bell"
      aria-current={current ? 'page' : undefined}
      aria-label={n ? 'Notifications, ' + n + ' unread' : 'Notifications'}
      to={'/patient?clinic=' + clinic + '&view=notifications'}
    >
      <Bell size={22} aria-hidden />
      {!!n && <b>{n > 99 ? '99+' : n}</b>}
    </Link>
  );
}

function Options({
  value,
  save,
  error,
  open,
  setOpen,
  busy,
}: {
  value: Preferences;
  error: string;
  open: boolean;
  setOpen: (v: boolean) => void;
  save: (p: Preferences) => void;
  busy: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const [small, setSmall] = useState(() => window.matchMedia('(max-width: 800px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 800px)');
    const resize = () => setSmall(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  const changed = value.email !== draft.email || value.reminders !== draft.reminders;
  const description = 'Confirmations, changes and cancellations always appear here.';
  const form = (
    <div className="notice-options">
      {small && error && <Alert tone="warning">{error}</Alert>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save(draft);
        }}
      >
        {(['reminders', 'email'] as const).map((key) => (
          <label key={key}>
            <input
              type="checkbox"
              disabled={busy}
              checked={draft[key]}
              onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
            />
            <span>
              <strong>{key === 'reminders' ? 'Appointment reminders' : 'Email copies'}</strong>
              <small>
                {key === 'reminders'
                  ? '24 hours and 15 minutes before your visit.'
                  : 'Copies stay in this demo. No email is sent.'}
              </small>
            </span>
          </label>
        ))}
        <Button disabled={busy || !changed} type="submit">
          Save settings
        </Button>
      </form>
    </div>
  );
  return small ? (
    <Dialog
      title="Delivery settings"
      description={description}
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setDraft(value);
          setOpen(false);
        } else setOpen(true);
      }}
      trigger={
        <Button variant="ghost" className="settings-trigger">
          <SlidersHorizontal size={16} aria-hidden />
          Delivery settings
        </Button>
      }
    >
      {form}
    </Dialog>
  ) : (
    <aside className="delivery-panel" aria-labelledby="notice-options">
      <h2 id="notice-options" className="cf-heading">
        Delivery settings
      </h2>
      <p>{description}</p>
      {form}
    </aside>
  );
}

export function Notifications(props: Props) {
  const { member, checking, recheck } = props;
  const [offset, setOffset] = useState(0);
  const { feed, failed, refresh } = useFeed(props, size, offset);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const header = headers(member);
  async function update(action: () => Promise<{ response: Response }>, success: string) {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const { response } = await action();
      if ([401, 403].includes(response.status)) return recheck();
      if (response.status === 409) {
        setError('Settings changed in another tab. Review the latest settings and try again.');
      } else if (!response.ok) throw Error();
      else {
        setMessage(success);
        setOpen(false);
      }
      await refresh();
    } catch {
      setError('Could not confirm your change. Refresh and try again.');
    } finally {
      setBusy(false);
    }
  }
  const signal = () => AbortSignal.timeout(8000);
  return (
    <main className="notice-centre">
      <PatientHeading title="Notifications">
        <p>Sydney time</p>
      </PatientHeading>
      <PatientTools clinic={member.clinic}>
        <Button variant="ghost" disabled={busy || checking} onClick={() => void refresh()}>
          <RefreshCw size={16} aria-hidden />
          Refresh
        </Button>
      </PatientTools>
      {failed && <Alert tone="warning">Could not refresh notifications. Try again.</Alert>}
      {error && <Alert tone="warning">{error}</Alert>}
      <div role="status" className="notice-status">
        {message}
      </div>
      {checking || !feed ? (
        !failed && <Skeleton variant="section" label="Loading notifications" />
      ) : (
        <div className="notice-layout">
          <section aria-label="Notification history">
            <div className="notice-tools">
              <strong>{feed.unread ? feed.unread + ' unread' : 'All caught up'}</strong>
              {!!feed.unread && (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void update(
                      () =>
                        api.POST('/notifications/read', {
                          params: { header },
                          signal: signal(),
                        }),
                      'All notifications marked as read.',
                    )
                  }
                >
                  <Check size={17} aria-hidden />
                  Mark all as read
                </Button>
              )}
            </div>
            {feed.total === 0 ? (
              <div className="notice-empty">
                <h2 className="cf-heading">No notifications yet</h2>
                <p>Your next booking confirmation will appear here.</p>
              </div>
            ) : (
              <ol>
                {feed.items.map((item) => {
                  const [title, Icon] = titles[item.kind];
                  return (
                    <li key={item.id} className={item.read ? '' : 'is-new'}>
                      <Icon size={22} aria-hidden />
                      <div>
                        <div className="notice-meta">
                          <time dateTime={item.createdAt}>
                            {stamp.format(new Date(item.createdAt))}
                          </time>
                          {!item.read && <b>Unread</b>}
                        </div>
                        <h2>{title}</h2>
                        {item.kind === 'recall' ? (
                          <Link
                            className="room-link"
                            to={'/patient?clinic=' + props.member.clinic + '&view=visits'}
                          >
                            Review dates in My visits
                          </Link>
                        ) : (
                          <p>{visit.format(new Date(item.startsAt))}</p>
                        )}
                        <div className="notice-actions">
                          <span>
                            <Mail size={15} aria-hidden />
                            {mail[item.email]}
                          </span>
                          {!item.read && (
                            <Button
                              variant="ghost"
                              disabled={busy}
                              onClick={() =>
                                void update(
                                  () =>
                                    api.POST('/notifications/{id}/read', {
                                      params: { header, path: { id: item.id } },
                                      signal: signal(),
                                    }),
                                  'Marked as read.',
                                )
                              }
                            >
                              Mark as read
                            </Button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
            {feed.total > size && (
              <nav aria-label="Notification pages">
                <Button
                  variant="ghost"
                  disabled={!offset || busy}
                  onClick={() => setOffset(offset - size)}
                >
                  Newer
                </Button>
                <span>Page {1 + offset / size}</span>
                <Button
                  variant="ghost"
                  disabled={offset + size >= feed.total || busy}
                  onClick={() => setOffset(offset + size)}
                >
                  Older
                </Button>
              </nav>
            )}
          </section>
          <Options
            key={feed.preferences.revision}
            error={error}
            open={open}
            setOpen={setOpen}
            value={feed.preferences}
            busy={busy}
            save={(body) =>
              void update(
                () =>
                  api.PUT('/notifications/preferences', {
                    body,
                    params: { header },
                    signal: signal(),
                  }),
                'Delivery settings saved.',
              )
            }
          />
        </div>
      )}
    </main>
  );
}
