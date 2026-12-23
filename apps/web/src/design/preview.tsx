import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Alert,
  Badge,
  Brand,
  Button,
  Card,
  Choice,
  ChoiceGroup,
  Dialog,
  Toggle,
} from '@careflow/ui';
import {
  ArrowRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Globe2,
  Video,
} from 'lucide-react';
import { Hills } from './art';
import { chronological, dates, doctors, slots, type Visit } from './schedule';
import './preview.css';

const calendar = dates(new Date());

function Profile({ index }: { index: number }) {
  const doctor = doctors[index];
  return (
    <>
      <span
        aria-hidden
        className="portrait"
        style={{ backgroundPositionX: index * 50 + '%' }}
      />
      <span className="identity">
        <strong>{doctor.name}</strong>
        <span className="specialty">General practitioner</span>
        <small>{doctor.languages}</small>
      </span>
    </>
  );
}

function VisitInfo({ visit }: { visit: Visit }) {
  return (
    <div className="visit">
      <div className="person">
        <Profile index={visit.doctor} />
      </div>
      <p>
        <CalendarDays aria-hidden />
        {calendar[visit.day].label}
      </p>
      <p>
        <Clock3 aria-hidden />
        {visit.time} · Sydney time
      </p>
      <p>
        <Video aria-hidden />
        Video visit · 30 min
      </p>
    </div>
  );
}

function Booking({ visits, book }: { visits: Visit[]; book: (visit: Visit) => void }) {
  const [doctor, setDoctor] = useState(0);
  const [start, setStart] = useState(0);
  const [choice, select] = useState<Visit>();
  const week = calendar.slice(start, start + 7);
  const range =
    week[0].number +
    ' ' +
    week[0].shortMonth +
    ' – ' +
    week[6].number +
    ' ' +
    week[6].shortMonth;
  function move(offset: number) {
    setStart(start + offset);
    select(undefined);
  }
  return (
    <div className="booking">
      <section className="practitioners">
        <h2 className="cf-heading" id="choose">
          Choose a doctor
        </h2>
        <ChoiceGroup
          aria-labelledby="choose"
          className="profiles"
          value={String(doctor)}
          onValueChange={(value) => {
            setDoctor(Number(value));
            select(undefined);
          }}
        >
          {doctors.map((d, i) => (
            <Choice key={d.name} value={String(i)}>
              <Profile index={i} />
            </Choice>
          ))}
        </ChoiceGroup>
      </section>
      <Card className="schedule" aria-labelledby="availability">
        <div className="week">
          <h2 className="cf-heading" id="availability">
            Choose a time
          </h2>
          <div className="pager">
            <Button
              size="icon"
              variant="ghost"
              aria-label="Previous week"
              disabled={!start}
              onClick={() => move(-7)}
            >
              <ChevronLeft aria-hidden size={18} />
            </Button>
            <strong aria-live="polite">{range}</strong>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Next week"
              disabled={start + 7 >= calendar.length}
              onClick={() => move(7)}
            >
              <ChevronRight aria-hidden size={18} />
            </Button>
          </div>
        </div>
        <div className="matrix">
          {week.map((date, i) => {
            const day = start + i;
            const available = slots(doctor, day, visits);
            return (
              <section key={day} aria-label={date.label}>
                <h3>
                  {date.weekday} <strong>{date.number}</strong>
                </h3>
                {available.length === 0 && <span>Full</span>}
                {available.map((time) => (
                  <Toggle
                    key={time}
                    aria-label={time + ' on ' + date.label}
                    pressed={choice?.day === day && choice.time === time}
                    onClick={() =>
                      select(
                        choice?.day === day && choice.time === time
                          ? undefined
                          : { doctor, day, time },
                      )
                    }
                  >
                    {time}
                  </Toggle>
                ))}
              </section>
            );
          })}
        </div>
        <div className="summary">
          <div aria-live="polite">
            {choice ? (
              <>
                <strong>
                  {calendar[choice.day].weekday} {calendar[choice.day].number}{' '}
                  {calendar[choice.day].shortMonth} · {choice.time}
                </strong>{' '}
                · {doctors[doctor].name}
              </>
            ) : (
              'Select a time to continue'
            )}
          </div>
          <Dialog
            trigger={
              <Button disabled={!choice}>
                Review booking <ArrowRight aria-hidden size={18} />
              </Button>
            }
            title="Review your booking"
            description="This preview only saves visits until you reload."
            confirm="Confirm booking"
            cancel="Change selection"
            onConfirm={() => {
              if (choice) book(choice);
            }}
          >
            {choice && <VisitInfo visit={choice} />}
          </Dialog>
        </div>
      </Card>
    </div>
  );
}

function App() {
  const [visits, setVisits] = useState<Visit[]>([]);
  const [list, showList] = useState(false);
  const [notice, setNotice] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);

  function go(toList: boolean, message = '') {
    showList(toList);
    setNotice(message);
    requestAnimationFrame(() => heading.current?.focus());
  }

  return (
    <>
      <header>
        <div className="wrap">
          <Brand />
          <nav aria-label="Patient portal">
            <button aria-pressed={!list} onClick={() => go(false)}>
              Book a visit
            </button>
            <button aria-pressed={list} onClick={() => go(true)}>
              My appointments{visits.length > 0 && <Badge>{visits.length}</Badge>}
            </button>
          </nav>
          <Badge>Preview</Badge>
        </div>
      </header>
      <main className="wrap">
        <div className="intro">
          <div>
            <h1 tabIndex={-1} ref={heading} className="cf-title">
              {list ? 'My appointments' : 'Book a video visit'}
            </h1>
            {!list && (
              <p>
                <Video aria-hidden />
                General practice
                <i />
                <Clock3 aria-hidden />
                30 min
                <i />
                <Globe2 aria-hidden />
                Sydney time
              </p>
            )}
          </div>
          {!list && <Hills />}
        </div>
        {list ? (
          <section className="appointments">
            {notice && <Alert tone="success">{notice}</Alert>}
            {!visits.length && <h2 className="cf-heading">No upcoming appointments</h2>}
            {visits.map((v) => (
              <Card key={v.day + v.time} className="appointment">
                <VisitInfo visit={v} />
                <Dialog
                  trigger={<Button variant="secondary">Cancel visit</Button>}
                  title="Cancel this visit?"
                  description="This will release your time slot."
                  destructive
                  confirm="Confirm cancellation"
                  cancel="Keep visit"
                  onConfirm={() => {
                    setVisits(visits.filter((item) => item !== v));
                    go(true, 'Appointment cancelled. The time is available again.');
                  }}
                >
                  <VisitInfo visit={v} />
                </Dialog>
              </Card>
            ))}
            <Button onClick={() => go(false)}>
              Book a visit <ArrowRight aria-hidden size={18} />
            </Button>
          </section>
        ) : (
          <Booking
            visits={visits}
            book={(visit) => {
              setVisits([...visits, visit].sort(chronological));
              go(true, 'Your video visit is booked.');
            }}
          />
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
