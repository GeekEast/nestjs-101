import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Brand, Hills, Icon } from './art';
import { chronological, dates, doctors, slots, type Visit } from './schedule';
import './preview.css';

const designs = ['Modern', 'Warm', 'Clinical'];
const calendar = dates(new Date());
const initial = { doctor: 0, day: 0, time: '' };

function direction() {
  return designs.find((name) => '#' + name.toLowerCase() === location.hash) ?? 'Warm';
}

function PreviewBar({ design }: { design: string }) {
  return (
    <aside>
      <span>
        <Icon name="layers" />
        Design preview
      </span>
      <nav aria-label="Compare designs">
        {designs.map((name, i) => (
          <a
            key={name}
            href={'#' + name.toLowerCase()}
            aria-current={design === name ? 'page' : undefined}
          >
            <b>{'ABC'[i]}</b>
            {name}
          </a>
        ))}
      </nav>
      <span>Sample data only</span>
    </aside>
  );
}

function Profile({ index }: { index: number }) {
  const doctor = doctors[index];
  return (
    <>
      <span
        aria-hidden="true"
        className="portrait"
        style={{ backgroundPositionX: index * 50 + '%' }}
      />
      <span className="details">
        <strong>{doctor.name}</strong>General practitioner<small>{doctor.languages}</small>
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
        <Icon name="calendar" />
        {calendar[visit.day].label}
      </p>
      <p>
        <Icon name="clock" />
        {visit.time} · Sydney time
      </p>
      <p>
        <Icon name="video" />
        Video visit · 30 min
      </p>
    </div>
  );
}

function App() {
  const [design, setDesign] = useState(direction);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [choice, choose] = useState(initial);
  const [list, showList] = useState(false);
  const [cancel, setCancel] = useState<Visit>();
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const change = () => setDesign(direction());
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  const { day, doctor, time } = choice;
  const start = day - (day % 7);
  const week = calendar.slice(start, start + 7);
  const crossesMonth = week[0].month !== week[6].month;
  const available = slots(doctor, day, visits);
  const matrix = design === 'Clinical';

  function go(toList: boolean, message = '') {
    showList(toList);
    setNotice(message);
    requestAnimationFrame(() => heading.current?.focus());
  }

  function confirm() {
    if (cancel) {
      setVisits(visits.filter((v) => v !== cancel));
      go(true, 'Appointment cancelled. The time is available again.');
    } else {
      setVisits([...visits, choice].sort(chronological));
      choose({ ...choice, time: '' });
      go(true, 'Your video visit is booked.');
    }
    dialog.current?.close();
  }

  function pickTime(index: number, value: string) {
    return (
      <button
        className="slot"
        key={value}
        aria-pressed={day === index && time === value}
        aria-label={value + ' on ' + calendar[index].label}
        onClick={() => choose({ doctor, day: index, time: value })}
      >
        {value}
      </button>
    );
  }

  return (
    <>
      <PreviewBar design={design} />
      <div className={design}>
        <header>
          <div className="wrap">
            <Brand />
            <nav aria-label="Patient portal">
              <button aria-pressed={!list} onClick={() => go(false)}>
                Book a visit
              </button>
              <button aria-pressed={list} onClick={() => go(true)}>
                My appointments{visits.length > 0 && <b>{visits.length}</b>}
              </button>
            </nav>
            <span className="avatar" aria-label="Jamie Davis">
              JD
            </span>
          </div>
        </header>
        <main className="wrap">
          <div className="intro">
            <div>
              <h1 tabIndex={-1} ref={heading}>
                {list ? 'My appointments' : 'Book a video visit'}
              </h1>
              {!list && (
                <p>
                  <Icon name="video" />
                  General practice
                  <i />
                  <Icon name="clock" />
                  30 min
                  <i />
                  <Icon name="globe" />
                  Sydney time
                </p>
              )}
            </div>
            {design === 'Warm' && !list && <Hills />}
          </div>

          {list ? (
            <section className="appointments">
              {notice && (
                <p role="status">
                  <Icon name="check" />
                  {notice}
                </p>
              )}
              {!visits.length && <h2>No upcoming appointments</h2>}
              {visits.map((v) => (
                <article key={v.day + v.time}>
                  <VisitInfo visit={v} />
                  <button
                    className="secondary"
                    onClick={() => {
                      setCancel(v);
                      dialog.current?.showModal();
                    }}
                  >
                    Cancel visit
                  </button>
                </article>
              ))}
              <button className="primary" onClick={() => go(false)}>
                Book a visit <Icon name="arrow" />
              </button>
            </section>
          ) : (
            <div className="booking">
              <section className="doctors" aria-label="Choose a doctor">
                <h2>Choose a doctor</h2>
                <div className="profiles">
                  {doctors.map((d, i) => (
                    <button
                      className="person"
                      key={d.name}
                      aria-pressed={doctor === i}
                      onClick={() => {
                        if (i !== doctor) choose({ doctor: i, day, time: '' });
                      }}
                    >
                      <Profile index={i} />
                      <span className="radio">{doctor === i && <Icon name="check" />}</span>
                    </button>
                  ))}
                </div>
              </section>
              <section className="schedule" aria-label="Choose a time">
                <div className="month">
                  <h2>{matrix ? 'Weekly availability' : 'Choose a time'}</h2>
                  <div className="pager">
                    <button
                      aria-label="Previous week"
                      disabled={!start}
                      onClick={() => choose({ doctor, day: day - 7, time: '' })}
                    >
                      <Icon name="left" />
                    </button>
                    <strong aria-live="polite">
                      {crossesMonth
                        ? week[0].shortMonth + ' – ' + week[6].shortMonth
                        : week[0].month}
                    </strong>
                    <button
                      aria-label="Next week"
                      disabled={start + 7 >= calendar.length}
                      onClick={() => choose({ doctor, day: day + 7, time: '' })}
                    >
                      <Icon name="right" />
                    </button>
                  </div>
                </div>
                <div className={matrix ? 'matrix' : 'days'}>
                  {week.map((d, i) => {
                    const index = start + i;
                    const date = (
                      <>
                        {d.weekday}
                        <strong>{d.number}</strong>
                      </>
                    );
                    if (matrix) {
                      const options = slots(doctor, index, visits);
                      return (
                        <section key={index} aria-label={d.label}>
                          <h3>{date}</h3>
                          {options.length ? (
                            options.map((value) => pickTime(index, value))
                          ) : (
                            <small>Full</small>
                          )}
                        </section>
                      );
                    }
                    return (
                      <button
                        key={index}
                        aria-label={d.label}
                        aria-pressed={day === index}
                        onClick={() => {
                          if (index !== day) choose({ doctor, day: index, time: '' });
                        }}
                      >
                        {date}
                      </button>
                    );
                  })}
                </div>
                {!matrix &&
                  (available.length ? (
                    ['am', 'pm'].map((part, i) => {
                      const options = available.filter((value) => value.endsWith(part));
                      return (
                        options.length > 0 && (
                          <div key={part} className="period">
                            <h3>
                              <Icon name={i ? 'sunset' : 'sun'} />
                              {i ? 'Afternoon' : 'Morning'}
                            </h3>
                            <div>{options.map((t) => pickTime(day, t))}</div>
                          </div>
                        )
                      );
                    })
                  ) : (
                    <p>No times left. Try another day.</p>
                  ))}
                <div className="actions">
                  <span aria-live="polite">
                    {time ? (
                      <>
                        <strong>
                          {calendar[day].weekday} {calendar[day].number}{' '}
                          {calendar[day].shortMonth} · {time}
                        </strong>
                        {doctors[doctor].name}
                      </>
                    ) : (
                      'Select a time to continue'
                    )}
                  </span>
                  <button
                    className="primary"
                    disabled={!time}
                    onClick={() => {
                      setCancel(undefined);
                      dialog.current?.showModal();
                    }}
                  >
                    Review booking <Icon name="arrow" />
                  </button>
                </div>
              </section>
            </div>
          )}
        </main>
        <dialog aria-labelledby="review" ref={dialog}>
          <button className="close" onClick={() => dialog.current?.close()} aria-label="Close">
            <Icon name="close" />
          </button>
          <h2 id="review">{cancel ? 'Cancel this visit?' : 'Review your booking'}</h2>
          <VisitInfo visit={cancel ?? choice} />
          <small>
            {cancel
              ? 'This will release your time slot.'
              : 'This preview only saves visits until you reload.'}
          </small>
          <button className="primary" onClick={confirm}>
            {cancel ? 'Confirm cancellation' : 'Confirm booking'}
          </button>
          <button className="secondary" onClick={() => dialog.current?.close()}>
            {cancel ? 'Keep visit' : 'Change selection'}
          </button>
        </dialog>
      </div>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
