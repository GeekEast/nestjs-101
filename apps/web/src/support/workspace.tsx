import { useQueryClient } from '@tanstack/react-query';
import {
  useNavigate,
  useSearchParams,
  useBlocker,
  useNavigationType,
  useLocation,
} from 'react-router';
import { useEffect, useLayoutEffect, useState } from 'react';
import { Alert, Button } from '@careflow/ui';
import {
  ArrowLeft,
  CalendarDays,
  History,
  ListChecks,
  ReceiptText,
  RefreshCcw,
  UsersRound,
  X,
} from 'lucide-react';
import { WorkspaceHeader } from '../workspace-header';
import type { Session } from '../portal-core/identity';
import {
  localDay,
  SupportContext,
  type Member,
  type Page,
  type Task,
  type Visit,
} from './desk';
import { Today } from './recalls';
import { Queue, DayBook } from './schedule';
import { Patients, Activity, Billing } from './people';
import { Editor } from './editor';
import { Details } from './shared';
import { Inbox } from '../portal-core/inbox';
import { Practice } from './practice';
import { TeamAccess } from './team';
import './support.css';

const sections = {
  Today: ListChecks,
  Schedule: CalendarDays,
  Patients: UsersRound,
  Billing: ReceiptText,
  Activity: History,
};
type Props = {
  member: Session;
  checking: boolean;
  recheck: () => void;
  signOut: () => Promise<void>;
};
export default function Support({ member, checking, recheck, signOut }: Props) {
  const [params] = useSearchParams();
  const go = useNavigate();
  const page =
    params.get('view') === 'inbox'
      ? 'Inbox'
      : member.role === 'admin' && params.get('view') === 'practice'
        ? 'Practice'
        : member.role === 'admin' && params.get('view') === 'access'
          ? 'Access'
          : ((Object.keys(sections) as (keyof typeof sections)[]).find(
              (name) => name.toLowerCase() === params.get('view'),
            ) ?? 'Today');
  const [person, pick] = useState<Member>();
  const [visit, inspect] = useState<Visit>();
  const [task, start] = useState<Task>();
  const [busy, setBusy] = useState(false);
  useBlocker(busy);
  const [notice, announce] = useState('');
  const client = useQueryClient();
  const refresh = () => void client.invalidateQueries({ queryKey: ['support'] });
  useEffect(() => {
    if (page !== 'Today' || task || visit || checking) return;
    const tick = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 60000);
    return () => clearInterval(tick);
  }, [page, task, visit, checking]);
  const navigation = useNavigationType();
  const { key } = useLocation();
  useLayoutEffect(() => {
    if (navigation !== 'POP') return;
    start(undefined);
    inspect(undefined);
    pick(undefined);
    announce('');
  }, [key, navigation]);
  function top() {
    window.scrollTo(0, 0);
  }
  function navigate(next: Page, p?: Member) {
    if (busy) return;
    start(undefined);
    inspect(undefined);
    pick(p);
    if (next !== page)
      void go(
        '/support?clinic=' +
          member.clinic +
          (next === 'Today' ? '' : '&view=' + next.toLowerCase()),
      );
    announce('');
    top();
  }
  return (
    <SupportContext.Provider
      value={{
        member,
        checking,
        recheck,
        refresh,
        patient: (p) => navigate('Patients', p),
        visit: (v) => {
          inspect(v);
          top();
        },
        begin: (t) => {
          start(t);
          announce('');
          top();
        },
      }}
    >
      <div className="support">
        <WorkspaceHeader
          member={member}
          checking={checking}
          busy={busy}
          signOut={signOut}
          {...(member.role === 'admin' ? { onAccess: () => navigate('Access') } : {})}
        >
          <nav className="workspace-nav" aria-label="Support navigation">
            {(Object.keys(sections) as (keyof typeof sections)[]).map((name) => {
              const Icon = sections[name];
              return (
                <button
                  key={name}
                  disabled={busy}
                  aria-current={name === page ? 'page' : undefined}
                  onClick={() => navigate(name)}
                >
                  <Icon size={20} aria-hidden />
                  {name}
                </button>
              );
            })}
          </nav>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Refresh workspace"
            disabled={checking || busy || !!task || !!visit}
            onClick={refresh}
          >
            <RefreshCcw size={19} aria-hidden />
          </Button>
        </WorkspaceHeader>
        <main aria-busy={busy}>
          {notice && (
            <div className="banner">
              <Alert tone="success">{notice}</Alert>
              <Button
                size="icon"
                aria-label="Dismiss"
                variant="ghost"
                onClick={() => announce('')}
              >
                <X size={16} />
              </Button>
            </div>
          )}
          <div hidden={!!task || !!visit} inert={checking || !!task || !!visit}>
            {page === 'Inbox' ? (
              <Inbox member={member} checking={checking} recheck={recheck} />
            ) : page === 'Practice' ? (
              <Practice member={member} checking={checking} recheck={recheck} />
            ) : page === 'Access' ? (
              <TeamAccess busy={busy} setBusy={setBusy} done={announce} />
            ) : page === 'Today' ? (
              <Today>
                <Queue key={localDay()} calendar={() => navigate('Schedule')} />
              </Today>
            ) : page === 'Schedule' ? (
              <DayBook />
            ) : page === 'Patients' ? (
              <Patients key={person?.id ?? 'list'} initial={person} />
            ) : page === 'Billing' ? (
              <Billing />
            ) : (
              <Activity />
            )}
          </div>
          {visit && !task && (
            <div className="single" inert={checking}>
              <Button
                variant="ghost"
                onClick={() => {
                  inspect(undefined);
                  top();
                }}
              >
                <ArrowLeft size={18} />
                {page}
              </Button>
              <Details v={visit} />
            </div>
          )}
          {task && (
            <Editor
              task={task}
              busy={busy}
              setBusy={setBusy}
              back={() => {
                start(undefined);
                top();
              }}
              done={(message) => {
                start(undefined);
                inspect(undefined);
                announce(message);
                refresh();
                top();
              }}
            />
          )}
        </main>
        <footer className="foot">
          <span>Support portal</span>
          <span>Training only · Sydney time</span>
        </footer>
      </div>
    </SupportContext.Provider>
  );
}
