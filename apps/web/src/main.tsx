import { createBrowserRouter, RouterProvider } from 'react-router';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { operations, type Operation } from '@careflow/api-client';
import { Alert, Badge, Brand, Button, Card, Skeleton, TextField } from '@careflow/ui';
import { ArrowUpRight, ArrowRight } from 'lucide-react';
import './style.css';
import { Portal } from './patient/portal';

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
          <Brand />
          <span className="badge">Developer workspace</span>
          <a className="patient-link" href="/patient">
            Patient portal
          </a>
          <a href="/clinician">Clinician workspace</a>
          {!location.hostname.endsWith('.ts.net') && (
            <a className="support-link" href="/support">
              Support portal
            </a>
          )}
          <a className="launch" href="/docs">
            Open Swagger UI <ArrowUpRight size={18} aria-hidden />
          </a>
        </div>
      </header>
      <main>
        <div className="heading">
          <div>
            <h1 className="cf-title">API directory</h1>
            <p>Browse the operations available in this CareFlow environment.</p>
          </div>
          <TextField
            label="Search operations"
            type="search"
            placeholder="Path, method or group"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {error ? (
          <Alert tone="danger">
            Could not load the API directory.{' '}
            <Button variant="secondary" onClick={() => refresh(retry + 1)}>
              Try again
            </Button>
          </Alert>
        ) : !items.length ? (
          <Skeleton label="Loading operations…" />
        ) : (
          <div className="layout">
            <nav aria-label="Operation groups">
              {groups.map((group) => (
                <Button
                  variant={section === group ? 'primary' : 'ghost'}
                  key={group}
                  aria-pressed={section === group}
                  onClick={() => setSection(group)}
                >
                  {group || 'All operations'}{' '}
                  <span>
                    {group ? items.filter((x) => x.group === group).length : items.length}
                  </span>
                </Button>
              ))}
            </nav>
            <Card aria-label="Endpoints">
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
                  <Badge
                    tone={
                      method === 'GET' ? 'success' : method === 'DELETE' ? 'danger' : 'neutral'
                    }
                  >
                    {method}
                  </Badge>
                  <code>{path}</code>
                  <small>{group}</small>
                  <ArrowRight aria-hidden size={17} />
                </a>
              ))}
              {!results.length && <p>No operations match this search.</p>}
            </Card>
          </div>
        )}
      </main>
    </>
  );
}
const route = location.pathname.replace(/\/$/, '');
const clinician = route === '/clinician';
const support = route === '/support';
const portal = support || clinician || route === '/patient';
if (portal)
  document.title = support
    ? 'CareFlow · Support portal'
    : clinician
      ? 'CareFlow · Clinician workspace'
      : 'CareFlow · Patient portal';
createRoot(document.getElementById('root')!).render(
  portal ? (
    <RouterProvider
      router={createBrowserRouter([
        { path: route, element: <Portal clinician={clinician} support={support} /> },
      ])}
    />
  ) : (
    <Directory />
  ),
);
