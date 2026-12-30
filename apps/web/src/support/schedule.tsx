import { useState } from 'react';
import { ArrowDownUp, ArrowLeft, ChevronRight, Plus, CalendarDays } from 'lucide-react';
import { Badge, Button, SelectField } from '@careflow/ui';
import {
  Book,
  Details,
  Doctor,
  Empty,
  Find,
  Heading,
  Mode,
  State,
  Status,
  Tabs,
  Week,
} from './shared';
import {
  attention,
  dateLabel,
  localDay,
  match,
  time,
  useDesk,
  useRead,
  type Visit,
  type Schedule,
} from './desk';

const filters = ['Active', 'Waiting', 'Attention', 'All'] as const;
type Filter = (typeof filters)[number];
function fits(v: Visit, f: Filter) {
  switch (f) {
    case 'Active':
      return v.status === 'scheduled' || v.status === 'in_progress';
    case 'Attention':
      return attention(v);
    case 'Waiting':
      return v.status === 'scheduled' && v.arrived;
    case 'All':
      return true;
  }
}
export function Queue({ calendar }: { calendar: () => void }) {
  const today = localDay(),
    { data, error } = useRead('day', today);
  const [query, search] = useState(''),
    [alpha, sort] = useState(false),
    [filter, choose] = useState<Filter>('Active');
  const [id, focus] = useState('');
  const list = (data?.visits ?? []).filter(
    (v) => match(v.patient, query) || match(v.doctor, query),
  );
  const rows = list.filter((v) => fits(v, filter));
  if (alpha) rows.sort((a, b) => a.patient.name.localeCompare(b.patient.name));
  const selected = id
    ? rows.find((v) => v.id === id)
    : (rows.find((v) => attention(v)) ?? rows[0]);
  return (
    <div className={'split queue ' + (id && selected ? 'push' : '')}>
      <div className="listzone">
        <Heading title="Today’s queue" sub={dateLabel(today) + ' · Sydney time'}>
          <Book />
        </Heading>
        <div className="rowline">
          <Find
            value={query}
            onChange={(q) => {
              search(q);
              focus('');
            }}
            label="Find a patient or clinician"
          />
          <Button variant="secondary" className="sort" onClick={() => sort(!alpha)}>
            <ArrowDownUp size={16} />
            {alpha ? 'By patient' : 'By time'}
          </Button>
        </div>
        <Tabs
          values={filters}
          choice={filter}
          onChange={(f) => {
            choose(f);
            focus('');
          }}
          count={data ? (f) => list.filter((v) => fits(v, f)).length : undefined}
        />
        {!data ? (
          <State error={error} label="Loading today’s queue" />
        ) : rows.length ? (
          <div className="qrows">
            <div className="gridrow thead">
              <span>Time</span>
              <span>Patient</span>
              <span className="docname">Clinician</span>
              <span>Status</span>
            </div>
            {rows.map((v) => (
              <button
                className="gridrow"
                key={v.id}
                onClick={() => focus(v.id)}
                aria-pressed={v.id === selected?.id}
              >
                <time>{time(v.startsAt)}</time>
                <span className="qp">
                  <b>{v.patient.name}</b>
                  <Mode v={v} />
                  <small className="smalldoc">{v.doctor.name}</small>
                </span>
                <span className="docname">{v.doctor.name}</span>
                {v.messages.some((m) => m.email === 'uncertain') ? (
                  <Badge tone="warning">Check email</Badge>
                ) : (
                  <Status v={v} />
                )}
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        ) : (
          <Empty>
            {query
              ? 'No matching visits.'
              : filter === 'Active'
                ? 'No active visits today.'
                : 'No visits in this view.'}
            {query || filter !== 'Active' ? (
              <Button
                variant="ghost"
                onClick={() => {
                  search('');
                  choose('Active');
                }}
              >
                Show active visits
              </Button>
            ) : (
              <Button variant="secondary" onClick={calendar}>
                <CalendarDays size={18} />
                View schedule
              </Button>
            )}
          </Empty>
        )}
      </div>
      {selected && (
        <aside className="inspect">
          <Button variant="ghost" className="back" onClick={() => focus('')}>
            <ArrowLeft size={16} />
            Today’s queue
          </Button>
          <Details v={selected} />
        </aside>
      )}
    </div>
  );
}
function Calendar({
  data,
  doctor,
  choose,
}: {
  data: Schedule;
  doctor: string;
  choose: (id: string) => void;
}) {
  const { begin, visit } = useDesk();
  const visits = data.visits.filter((v) => v.status !== 'cancelled');
  const cells = [...visits, ...data.openings];
  const all = [...new Set(cells.map((x) => x.startsAt))].sort();
  const doctors = data.doctors.filter((d) =>
    cells.some((x) => ('doctor' in x ? x.doctor.id : x.doctorId) === d.id),
  );
  const selected = doctors.find((d) => d.id === doctor) ?? doctors[0];
  const [start, page] = useState(0);
  if (!selected)
    return <Empty>No published openings or visits on this day. Try another date.</Empty>;
  const slice = doctors.slice(start, start + 3);
  return (
    <>
      {doctors.length > 3 && (
        <div className="between pages">
          <Button variant="ghost" disabled={start === 0} onClick={() => page(start - 3)}>
            Previous clinicians
          </Button>
          <Button
            variant="ghost"
            disabled={start + 3 >= doctors.length}
            onClick={() => page(start + 3)}
          >
            More clinicians
          </Button>
        </div>
      )}
      <div className="phone-doctors">
        <SelectField
          label="Clinician"
          value={selected.id}
          onChange={(e) => choose(e.target.value)}
        >
          {doctors.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="diary">
        <div className="calrow calhead">
          <span>Time</span>
          {doctors.map((d) => (
            <div
              key={d.id}
              className={
                'dochead ' +
                (selected.id === d.id ? 'chosen ' : '') +
                (slice.includes(d) ? 'inview' : '')
              }
            >
              <Doctor d={d} />
            </div>
          ))}
        </div>
        {all.map((at) => (
          <div className="calrow" key={at}>
            <time>{time(at)}</time>
            {doctors.map((d) => {
              const v = visits.find((x) => x.startsAt === at && x.doctor.id === d.id),
                o = data.openings.find((x) => x.startsAt === at && x.doctorId === d.id);
              const cls =
                'slot ' +
                (selected.id === d.id ? 'chosen ' : '') +
                (slice.includes(d) ? 'inview ' : '');
              if (v)
                return (
                  <button
                    key={d.id}
                    className={cls + 'event ' + (v.terms?.mode ?? '')}
                    onClick={() => visit(v)}
                  >
                    <span>
                      <b>{v.patient.name}</b>
                      <Mode v={v} />
                    </span>
                    {v.status !== 'scheduled' || v.arrived || attention(v) ? (
                      <Status v={v} />
                    ) : (
                      <ChevronRight size={16} />
                    )}
                  </button>
                );
              return o ? (
                <button
                  className={cls + 'vacant'}
                  key={d.id}
                  aria-label={'Book ' + time(at) + ' with ' + d.name}
                  onClick={() => begin({ kind: 'book', opening: o })}
                >
                  <Plus size={16} />
                  Available
                </button>
              ) : (
                <div className={cls + 'gone'} key={d.id}>
                  –
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </>
  );
}
export function DayBook() {
  const [date, setDate] = useState(localDay()),
    [doctor, choose] = useState('');
  const { data, error } = useRead('day', date);
  return (
    <div className="daybook">
      <Heading title="Day book" sub={dateLabel(date) + ' · Sydney time'}>
        <Book date={date} />
      </Heading>
      <Week date={date} onChange={setDate} />
      {data ? (
        <Calendar key={date} data={data} doctor={doctor} choose={choose} />
      ) : (
        <State error={error} label="Loading the day book" />
      )}
    </div>
  );
}
