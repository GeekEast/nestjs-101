-- One selected pin per component. A PR can trigger a release and select an earlier one.
CREATE SCHEMA IF NOT EXISTS lab;
CREATE TABLE IF NOT EXISTS lab.phases (
  pin text PRIMARY KEY,
  portal text NOT NULL,
  run_id bigint NOT NULL,
  trigger_kind text NOT NULL,
  candidate text NOT NULL,
  digest text NOT NULL,
  attempts integer NOT NULL,
  dispatch integer NOT NULL,
  queue integer NOT NULL,
  build integer,
  push integer,
  gate integer NOT NULL,
  other integer NOT NULL,
  observation text NOT NULL,
  progress integer,
  analysis integer,
  source text NOT NULL
);

-- API publications have no Kargo candidate. Keep the existing column order for upgrades.
ALTER TABLE lab.phases ALTER COLUMN candidate DROP NOT NULL;
ALTER TABLE lab.phases ADD COLUMN IF NOT EXISTS migration integer,
  ADD COLUMN IF NOT EXISTS failed_at timestamptz,
  ADD COLUMN IF NOT EXISTS api_ready integer,
  ADD COLUMN IF NOT EXISTS worker_ready integer,
  ADD COLUMN IF NOT EXISTS relay_ready integer,
  ADD COLUMN IF NOT EXISTS projection_ready integer;
CREATE OR REPLACE VIEW release_trace AS
SELECT CASE WHEN f.portal='api' THEN 'API' ELSE initcap(f.portal) END AS portal, f.run_id, f.trigger_kind, f.pin, f.candidate, f.digest,
       f.source, f.attempts, f.dispatch, f.queue, f.build, f.push, f.gate, f.other,
       f.progress, f.analysis, f.observation,
       src.pull_request_key AS source_pr, selected.pull_request_key AS pin_pr,
       selected.merged_date AS selected_at, active.finished_date AS healthy_at,
       extract(epoch FROM selected.merged_date - src.merged_date)::int AS to_pin,
       extract(epoch FROM active.finished_date - selected.merged_date)::int AS rollout,
       extract(epoch FROM active.finished_date - src.merged_date)::int AS lead,
       extract(epoch FROM active.finished_date - src.created_date)::int AS cycle,
       f.migration,f.failed_at,f.api_ready,f.worker_ready,f.relay_ready,f.projection_ready
FROM lab.phases f
JOIN pull_requests src ON src.merge_commit_sha = f.source AND src.status = 'MERGED'
JOIN pull_requests selected ON selected.merge_commit_sha = f.pin
  AND selected.base_repo_id = src.base_repo_id AND selected.status = 'MERGED'
LEFT JOIN (
  SELECT d.name, split_part(d.id, ':', 3) AS pin, c.commit_sha, d.started_date, c.finished_date
  FROM cicd_deployments d JOIN cicd_deployment_commits c
    ON c.cicd_deployment_id = d.id AND c.cicd_scope_id = d.cicd_scope_id
  WHERE d.environment = 'DEVELOPMENT' AND c.environment = d.environment
    AND d.result = 'SUCCESS' AND c.result = 'SUCCESS'
) active ON active.name = f.portal AND active.pin = f.pin AND active.commit_sha = f.source
  AND active.started_date = selected.merged_date AND f.observation = 'Healthy';

REVOKE ALL ON release_trace FROM PUBLIC;

-- Use the next verified healthy pin in the same component, including same-pin retries.
-- A blocked candidate never establishes an incident or customer downtime.
CREATE OR REPLACE VIEW release_recovery AS
SELECT r.portal,r.pin_pr,r.selected_at,r.failed_at,r.observation,
       h.pin_pr AS restored_by,h.healthy_at AS restored_at,
       extract(epoch FROM r.failed_at-r.selected_at)::int AS detect_seconds,
       extract(epoch FROM h.healthy_at-r.failed_at)::int AS recovery_seconds
FROM release_trace r
LEFT JOIN LATERAL (
  SELECT pin_pr,healthy_at FROM release_trace
  WHERE portal=r.portal AND (pin=r.pin OR selected_at>=r.failed_at)
    AND healthy_at>=r.failed_at
  ORDER BY healthy_at,pin LIMIT 1
) h ON true
WHERE r.failed_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS lab.observer (
  singleton boolean PRIMARY KEY CHECK (singleton),
  reported timestamptz NOT NULL, checked timestamptz, api_checked timestamptz,
  unavailable integer NOT NULL, missing integer NOT NULL, unobserved integer NOT NULL,
  github_error boolean NOT NULL, history_gap boolean NOT NULL, failed integer NOT NULL,
  removed bigint NOT NULL
);
CREATE OR REPLACE VIEW release_monitor AS
SELECT CASE WHEN reported IS NULL OR reported < now()-interval '5 minutes' THEN 'Reporter stale'
    WHEN github_error OR checked IS NULL OR api_checked IS NULL OR checked<now()-interval '8 minutes' OR api_checked<now()-interval '12 minutes' THEN 'Collector stale'
    WHEN failed+missing+unavailable>0 OR history_gap THEN 'Evidence gap'
    WHEN unobserved>0 THEN 'Pending'
    ELSE 'Current' END AS status, o.*
FROM (VALUES (true)) AS seed(id) LEFT JOIN lab.observer o ON o.singleton=seed.id;
REVOKE ALL ON release_recovery,release_monitor FROM PUBLIC;
