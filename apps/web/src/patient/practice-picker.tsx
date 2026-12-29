import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Dialog, SelectField, Skeleton, TextField, Toggle } from '@careflow/ui';
import { createApiClient, type components } from '@careflow/api-client';
import { ArrowRight, Check, LocateFixed, MapPin, Search } from 'lucide-react';
import { fee, type Option, type Service } from '../booking';
import { areas, kilometres, isToday, type Origin } from './places';
import { clinics, type Clinic } from '../portal-core/identity';
import './practice-picker.css';

type Practice = components['schemas']['PracticeView'];
interface Props {
  clinic: Clinic;
  service: Service;
  selected: Extract<Option, { mode: 'in_person' }>;
  doctorId: string;
  doctorName?: string;
  disabled: boolean;
  select: (id: string) => void;
  recheck: () => void;
}
const format = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'Australia/Sydney',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
});

export function PracticePicker(props: Props) {
  const [open, setOpen] = useState(false);
  const { location } = props.selected;
  return (
    <div className="practice-choice">
      <MapPin aria-hidden size={21} />
      <div>
        <strong>{location.name}</strong>
        <span>{location.address}</span>
      </div>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Find a practice"
        description={[
          clinics[props.clinic],
          props.service.name,
          fee(props.service.feeCents),
          props.doctorName,
        ]
          .filter(Boolean)
          .join(' · ')}
        trigger={
          <Button variant="secondary" disabled={props.disabled}>
            <Search aria-hidden size={17} />
            Find a practice
          </Button>
        }
      >
        {open && (
          <Finder
            {...props}
            select={(id) => {
              setOpen(false);
              props.select(id);
            }}
          />
        )}
      </Dialog>
    </div>
  );
}

function Finder({ service, selected, clinic, doctorId, select, recheck }: Props) {
  const [details, setDetails] = useState<Practice[] | 'unavailable'>();
  const [index, setIndex] = useState<string>();
  const [query, setQuery] = useState('');
  const [origin, setOrigin] = useState<Origin>();
  const [locationStatus, setLocationStatus] = useState<'waiting' | 'denied'>();
  const [sort, setSort] = useState('earliest');
  const [radius, setRadius] = useState(0);
  const [today, setToday] = useState(false);
  const [limit, setLimit] = useState(6);
  const [areaLimit, setAreaLimit] = useState(4);
  const generation = useRef(0);

  useEffect(() => {
    // Load the same public reference file for everyone. No search or GPS values leave the page.
    void import('./au-postcodes.tsv?raw').then(
      (m) => setIndex(m.default),
      () => setIndex(''),
    );
    return () => {
      generation.current++;
    };
  }, []);

  useEffect(() => {
    const request = new AbortController();
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
    void createApiClient('patient')
      .GET('/practices', {
        signal,
        params: {
          header: { 'x-clinic': clinic },
          query: { serviceId: service.id, doctorId: doctorId || undefined },
        },
      })
      .then(({ data, response }) => {
        if (request.signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          recheck();
          return;
        }
        setDetails(response.ok && data ? data : 'unavailable');
      })
      .catch(() => {
        if (!request.signal.aborted) setDetails('unavailable');
      });
    return () => request.abort();
  }, [clinic, doctorId, service.id, recheck]);

  function changeOrigin(point?: Origin) {
    generation.current++;
    setLocationStatus(undefined);
    setOrigin(point);
    setQuery('');
    setLimit(6);
    setAreaLimit(4);
    setRadius(0);
    setSort(point ? 'nearest' : 'earliest');
  }

  function locate() {
    const current = ++generation.current;
    setLocationStatus('waiting');
    const unavailable = () => {
      if (current === generation.current) setLocationStatus('denied');
    };
    if (!navigator.geolocation) return unavailable();
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (current === generation.current)
          changeOrigin({
            label: 'Current location',
            latitude: coords.latitude,
            longitude: coords.longitude,
          });
      },
      unavailable,
      { timeout: 8000, maximumAge: 60000 },
    );
  }

  const term = query.toLowerCase().trim();
  const suggestions = useMemo(
    () => (term.length >= 2 && index ? areas(index, term) : []),
    [index, term],
  );
  const now = Date.now();
  const lookup = new Map(
    (Array.isArray(details) ? details : []).map((item) => [item.optionId, item]),
  );
  const practices = service.options
    .filter((o) => o.mode === 'in_person')
    .flatMap((option) => {
      const info = lookup.get(option.id);
      if (!info && details !== 'unavailable') return [];
      const { latitude, longitude, locality, lastVisit, nextAt } = info ?? {};
      const distance =
        origin && latitude != null && longitude != null
          ? kilometres(origin, { latitude, longitude })
          : undefined;
      const time = nextAt && Date.parse(nextAt) > now ? Date.parse(nextAt) : Infinity;
      return [
        {
          option,
          locality,
          distance,
          time,
          visited: lastVisit ? Date.parse(lastVisit) : 0,
          availableToday: isToday(nextAt ?? null, now),
        },
      ];
    });
  const recent = practices.filter((p) => p.visited).sort((a, b) => b.visited - a.visited)[0];
  const results = practices
    .filter(
      ({ option, locality, distance, availableToday }) =>
        (!term ||
          [option.location.name, option.location.address, locality].some((s) =>
            s?.toLowerCase().includes(term),
          )) &&
        (!radius || (distance != null && distance <= radius)) &&
        (!today || availableToday),
    )
    .sort((a, b) => {
      const byDistance = (a.distance ?? Infinity) - (b.distance ?? Infinity);
      const byTime = a.time - b.time;
      return sort === 'nearest' ? byDistance || byTime : byTime || byDistance;
    });

  return (
    <div className="practice-search">
      {origin ? (
        <div className="search-origin">
          <strong>
            <MapPin aria-hidden size={17} />
            {origin.label}
          </strong>
          <Button variant="ghost" onClick={() => changeOrigin()}>
            Change
          </Button>
        </div>
      ) : (
        <>
          <TextField
            label="Suburb, postcode or practice"
            type="search"
            placeholder="e.g. Chatswood or 2067"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="off"
            value={query}
            onChange={(e) => {
              generation.current++;
              setLocationStatus(undefined);
              setQuery(e.target.value);
              setLimit(6);
              setAreaLimit(4);
            }}
          />
          {term.length >= 2 && index === undefined && (
            <span role="status">Finding suburbs…</span>
          )}
          {suggestions.length > 0 && (
            <div className="practice-suggestions" aria-label="Matching suburbs" role="group">
              {suggestions.slice(0, areaLimit).map((area) => (
                <button type="button" key={area.label} onClick={() => changeOrigin(area)}>
                  <MapPin size={16} aria-hidden />
                  {area.label}
                </button>
              ))}
              {suggestions.length > areaLimit && (
                <Button variant="ghost" onClick={() => setAreaLimit(areaLimit + 6)}>
                  More suburbs
                </Button>
              )}
            </div>
          )}
          {index === '' && (
            <Alert tone="warning">
              Suburb search is unavailable. Search by practice name or use your location.
            </Alert>
          )}
          {details !== 'unavailable' && (
            <Button
              variant="ghost"
              className="locate"
              onClick={locate}
              disabled={locationStatus === 'waiting'}
            >
              <LocateFixed aria-hidden size={18} />
              {locationStatus === 'waiting' ? 'Locating…' : 'Use my current location'}
            </Button>
          )}
          {locationStatus === 'denied' && (
            <Alert tone="warning">
              Location unavailable. Enter a suburb or postcode instead.
            </Alert>
          )}
        </>
      )}
      {details === undefined ? (
        <Skeleton label="Looking for practices" />
      ) : (
        <>
          {details === 'unavailable' ? (
            <Alert tone="warning">
              Distances and live times are unavailable. Choose a practice to check its schedule.
            </Alert>
          ) : (
            <>
              <div className="practice-filters">
                {origin && (
                  <>
                    <SelectField
                      label="Sort by"
                      value={sort}
                      onChange={(e) => setSort(e.target.value)}
                    >
                      <option value="nearest">Nearest</option>
                      <option value="earliest">Earliest</option>
                    </SelectField>
                    <SelectField
                      label="Distance"
                      value={radius}
                      onChange={(e) => setRadius(Number(e.target.value))}
                    >
                      <option value={0}>Any distance</option>
                      {[5, 10, 25].map((n) => (
                        <option key={n} value={n}>
                          Within {n} km
                        </option>
                      ))}
                    </SelectField>
                  </>
                )}
                <Toggle pressed={today} onClick={() => setToday(!today)}>
                  Available today
                </Toggle>
              </div>
              {origin && (
                <small>Approximate straight-line distances. Times shown in Sydney time.</small>
              )}
            </>
          )}
          {!term && !origin && !today && recent && (
            <button
              type="button"
              className="last-practice"
              onClick={() => select(recent.option.id)}
            >
              Last visited · {recent.option.location.name} <ArrowRight aria-hidden size={16} />
            </button>
          )}
          {results.length > 0 ? (
            <div className="practice-results">
              <strong role="status">
                {results.length} {results.length === 1 ? 'practice' : 'practices'}
                {!origin && details !== 'unavailable' ? ' · Earliest first' : ''}
              </strong>
              {results.slice(0, limit).map(({ option, locality, distance, time }) => {
                const chosen = option.id === selected.id;
                return (
                  <button
                    type="button"
                    className="practice-result"
                    key={option.id}
                    aria-current={chosen}
                    onClick={() => select(option.id)}
                  >
                    <strong>
                      {option.location.name}{' '}
                      {chosen && <Check size={16} aria-label="Current practice" />}
                    </strong>
                    {origin && details !== 'unavailable' && (
                      <span className="practice-distance">
                        {distance == null ? 'Distance unknown' : distance.toFixed(1) + ' km'}
                      </span>
                    )}
                    <span>{locality}</span>
                    <span>{option.location.address}</span>
                    {details !== 'unavailable' && (
                      <span className={Number.isFinite(time) ? 'practice-next' : ''}>
                        {Number.isFinite(time)
                          ? 'Next · ' + format.format(time)
                          : 'No available times'}
                      </span>
                    )}
                  </button>
                );
              })}
              {results.length > limit && (
                <Button variant="secondary" onClick={() => setLimit(limit + 6)}>
                  Show more practices
                </Button>
              )}
            </div>
          ) : (
            !suggestions.length && (
              <div role="status">
                <strong>No matching practices</strong>
                <p>
                  {today || radius
                    ? 'Try removing a filter.'
                    : 'Try another suburb, postcode or practice name.'}
                </p>
                <Button
                  variant="ghost"
                  onClick={() => {
                    changeOrigin();
                    setToday(false);
                  }}
                >
                  Show all practices
                </Button>
              </div>
            )
          )}
        </>
      )}
      <small>
        Suburb data adapted from{' '}
        <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">
          GeoNames
        </a>{' '}
        ·{' '}
        <a href="https://creativecommons.org/licenses/by/4.0/" rel="noreferrer" target="_blank">
          CC BY 4.0
        </a>
      </small>
    </div>
  );
}
