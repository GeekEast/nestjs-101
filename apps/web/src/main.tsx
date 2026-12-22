import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { operations, type Operation } from '@careflow/api-client';
import './style.css';

function Directory() {
  const [items, setItems] = useState<Operation[]>([]);
  const [error, setError] = useState(false);
  const [query, setQuery] = useState('');
  const [section, setSection] = useState('');
  const [retry, refresh] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setError(false);
    operations(AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]))
      .then(setItems)
      .catch(() => {
        if (!ctrl.signal.aborted) setError(true);
      });
    return () => ctrl.abort();
  }, [retry]);
  const groups = ['', ...new Set(items.map((x) => x.group).sort())];
  const results = items.filter(
    (x) =>
      (!section || x.group === section) &&
      [x.path, x.group, x.method, x.id]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <header>
        <div className="row">
          <strong>
            <svg viewBox="0 0 36 36" aria-hidden="true">
              <rect width="36" height="36" rx="11" fill="#07665c" />
              <path
                d="M5 18h7l4-9 5 18 4-9h6"
                stroke="white"
                strokeWidth="2.7"
                strokeLinejoin="round"
                fill="none"
              />
            </svg>
            CareFlow
          </strong>
          <span className="badge">Developer workspace</span>
          <a className="launch" href="/docs">
            Open Swagger UI <span aria-hidden="true">↗</span>
          </a>
        </div>
      </header>
      <main>
        <div className="heading">
          <div>
            <h1>API directory</h1>
            <p>Browse the operations available in this CareFlow environment.</p>
          </div>
          <label>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <circle cx="10" cy="10" r="7" />
              <path d="m15 15 6 6" />
            </svg>
            <input
              type="search"
              placeholder="Search by path, method or group"
              aria-label="Search operations"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
        {error ? (
          <section role="alert">
            Could not load the API directory.{' '}
            <button onClick={() => refresh(retry + 1)}>Try again</button>
          </section>
        ) : !items.length ? (
          <p role="status">Loading operations…</p>
        ) : (
          <div className="layout">
            <nav aria-label="Operation groups">
              {groups.map((group) => (
                <button
                  key={group}
                  aria-pressed={section === group}
                  onClick={() => setSection(group)}
                >
                  {group || 'All operations'}{' '}
                  <span>
                    {group ? items.filter((x) => x.group === group).length : items.length}
                  </span>
                </button>
              ))}
            </nav>
            <section aria-label="Endpoints">
              <div className="summary">
                <b>{section || 'All operations'}</b>
                <span aria-live="polite">{results.length} results</span>
              </div>
              {results.map(({ path, group, id, method }) => (
                <a
                  className="endpoint"
                  key={method + path}
                  href={
                    id
                      ? '/docs#/' + encodeURIComponent(group) + '/' + encodeURIComponent(id)
                      : '/docs'
                  }
                >
                  <b className={method}>{method}</b>
                  <code>{path}</code>
                  <small>{group}</small>
                  <span aria-hidden="true">→</span>
                </a>
              ))}
              {!results.length && <p>No operations match this search.</p>}
            </section>
          </div>
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<Directory />);
