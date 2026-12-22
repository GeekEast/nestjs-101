import { useEffect, useState } from 'react';
import { useApi } from '@backstage/core-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { Link } from 'react-router-dom';
import './overview.css';

const repo = 'https://github.com/GeekEast/nestjs-101';
const entity = '/catalog/default/component/careflow-';
type Run = {
  id: number;
  name: string;
  head_sha: string;
  status: string;
  conclusion: string | null;
  created_at: string;
};
type Snapshot = {
  links: { title?: string; url: string }[];
  timestamp: number;
  replicas: string;
};
function useRuns() {
  const [runs, set] = useState<Run[]>();
  useEffect(() => {
    const ac = new AbortController();
    async function refresh() {
      try {
        const res = await fetch(
          'https://api.github.com/repos/GeekEast/nestjs-101/actions/runs?branch=main&per_page=5',
          { signal: ac.signal, credentials: 'omit' },
        );
        if (!res.ok) throw new Error();
        set((await res.json()).workflow_runs);
      } catch {
        if (!ac.signal.aborted) set([]);
      }
    }
    refresh();
    const timer = setInterval(refresh, 120000);
    return () => {
      clearInterval(timer);
      ac.abort();
    };
  }, []);
  return runs;
}
export function Overview() {
  const catalog = useApi(catalogApiRef);
  const [state, set] = useState<Snapshot>();
  const [now, time] = useState(Date.now());
  const runs = useRuns();
  useEffect(() => {
    let active = true;
    const load = async () => {
      time(Date.now());
      const system = await catalog
        .getEntityByRef('system:default/careflow')
        .catch(() => undefined);
      const ann = system?.metadata.annotations;
      if (active)
        set({
          links: system?.metadata.links ?? [],
          timestamp: Number(ann?.['careflow.dev/captured-at'] ?? 0),
          replicas: ann?.['careflow.dev/replicas'] ?? '',
        });
    };
    load();
    const timer = setInterval(load, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [catalog]);
  const fresh = state?.timestamp && now - state.timestamp < 900000;
  return (
    <main className="cf">
      <header>
        <span>
          <b>+</b> CareFlow <i>/</i> Engineering
        </span>
        <a href={repo}>GeekEast / nestjs-101 ↗</a>
      </header>
      <section className="hero">
        <div>
          <small>Developer workspace</small>
          <h1>CareFlow engineering</h1>
          <p>Explore the clinic platform, inspect Dev and find a runbook.</p>
          <div className="tools">
            <Link to="/catalog">Browse catalog →</Link>
            <Link to="/docs/default/system/careflow">Read the handbook</Link>
          </div>
        </div>
        <svg viewBox="0 0 320 156" aria-hidden="true">
          <defs>
            <pattern id="grid" width="16" height="16" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1.25" fill="#559a98" />
            </pattern>
          </defs>
          <rect width="320" height="156" fill="url(#grid)" />
          <path
            d="M0 87H75L95 61L121 113L154 14L184 135L205 71L219 87H306"
            stroke="#77eed1"
            strokeWidth="3"
            fill="none"
            strokeLinejoin="round"
          />
          <circle cx="306" cy="87" r="6" fill="#77eed1" />
        </svg>
      </section>
      <div className="columns">
        <section>
          <div className="row">
            <h2>Dev access</h2>
            <small>Tailscale</small>
          </div>
          <div className="quick">
            {state?.links.map((l) => (
              <a href={l.url} key={l.url}>
                {l.title} ↗
              </a>
            ))}
          </div>
          {!state?.links.length && <p>Connect Tailscale and refresh the local directory.</p>}
          <div className="row">
            <h2>Workloads</h2>
            <small>
              {fresh
                ? 'Snapshot · ' + new Date(state!.timestamp).toLocaleTimeString()
                : 'Snapshot unavailable'}
            </small>
          </div>
          {['api', 'web'].map((role) => (
            <Link className="service" key={role} to={entity + role + '/kubernetes'}>
              <div>
                <strong>careflow-{role}</strong>
                <br />
                <span>
                  {role === 'api' ? 'NestJS · HTTP, relay and worker' : 'React · Nginx'}
                </span>
              </div>
              <span>Kubernetes →</span>
            </Link>
          ))}
          {fresh ? <p>{state?.replicas}</p> : <p>Use a sandbox context for workload status.</p>}
          <p>
            Refresh the local snapshot with <code>pnpm backstage:refresh</code>
          </p>
        </section>
        <section>
          <div className="row">
            <h2>GitHub Actions</h2>
            <a href={repo + '/actions'}>All runs ↗</a>
          </div>
          <small>main · public activity</small>
          {runs?.map((r) => (
            <a key={r.id} className="workflow" href={repo + '/actions/runs/' + r.id}>
              <div>
                <strong>{r.name}</strong>
                <br />
                <span>
                  {r.head_sha.slice(0, 7)} · {new Date(r.created_at).toLocaleString()}
                </span>
              </div>
              <em data-status={r.conclusion}>{r.conclusion ?? r.status}</em>
            </a>
          ))}
          {runs?.length === 0 && <p>Public feed unavailable. Open All runs on GitHub.</p>}
          {!runs && <p>Loading recent builds…</p>}
        </section>
      </div>
      <footer>
        <Link to="/catalog/default/api/careflow-rest/definition">OpenAPI definition →</Link>
        <Link to="/catalog-graph">System graph →</Link>
        <Link to="/search">Search documentation →</Link>
      </footer>
    </main>
  );
}
