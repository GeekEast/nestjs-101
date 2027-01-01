-- One selected pin per portal. A PR can trigger a release and select an earlier one.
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

CREATE OR REPLACE VIEW release_trace AS
SELECT initcap(f.portal) AS portal, f.run_id, f.trigger_kind, f.pin, f.candidate, f.digest,
       f.source, f.attempts, f.dispatch, f.queue, f.build, f.push, f.gate, f.other,
       f.progress, f.analysis, f.observation,
       src.pull_request_key AS source_pr, selected.pull_request_key AS pin_pr,
       selected.merged_date AS selected_at, active.finished_date AS healthy_at,
       extract(epoch FROM selected.merged_date - src.merged_date)::int AS to_pin,
       extract(epoch FROM active.finished_date - selected.merged_date)::int AS rollout,
       extract(epoch FROM active.finished_date - src.merged_date)::int AS lead,
       extract(epoch FROM active.finished_date - src.created_date)::int AS cycle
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
