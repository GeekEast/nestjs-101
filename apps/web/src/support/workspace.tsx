import { useEffect, useState } from 'react';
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
import type { Session } from '../patient/identity';
import {
  localDay,
  SupportContext,
  type Member,
  type Page,
  type Task,
  type Visit,
} from './desk';
import { Queue, DayBook } from './schedule';
import { Patients, Activity, Billing } from './people';
import { Editor } from './editor';
import { Details } from './shared';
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
  const [page, show] = useState<Page>('Today');
  const [person, pick] = useState<Member>();
  const [visit, inspect] = useState<Visit>();
  const [task, start] = useState<Task>();
  const [busy, setBusy] = useState(false);
  const [notice, announce] = useState('');
  const [revision, bump] = useState(0);
  const refresh = () => bump((i) => i + 1);
  useEffect(() => {
    if (page !== 'Today' || task || visit || checking) return;
    const tick = setInterval(() => {
      if (document.visibilityState === 'visible') bump((i) => i + 1);
    }, 60000);
    return () => clearInterval(tick);
  }, [page, task, visit, checking]);
  function top() {
    window.scrollTo(0, 0);
  }
  function navigate(next: Page, p?: Member) {
    if (busy) return;
    start(undefined);
    inspect(undefined);
    pick(p);
    show(next);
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
        revision,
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
        <WorkspaceHeader member={member} checking={checking} busy={busy} signOut={signOut}>
          <nav className="workspace-nav" aria-label="Support navigation">
            {(Object.keys(sections) as Page[]).map((name) => {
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
            {page === 'Today' ? (
              <Queue key={localDay()} calendar={() => navigate('Schedule')} />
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
