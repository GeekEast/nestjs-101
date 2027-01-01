-- The webhook owns pull_requests. Keep Actions observations outside DevLake's schema.
CREATE SCHEMA lab;
CREATE TABLE lab.observations (
  series text NOT NULL,
  run_id bigint NOT NULL,
  head text NOT NULL,
  pr integer,
  created_ms bigint NOT NULL,
  outcome text NOT NULL,
  seconds numeric CHECK (seconds >= 0),
  PRIMARY KEY (series, run_id)
);

CREATE VIEW github_metrics AS
WITH totals AS (
  SELECT series, count(*) AS samples,
    count(*) FILTER (WHERE outcome = 'success') AS passed,
    count(*) FILTER (WHERE outcome = 'failure') AS failed,
    count(*) FILTER (WHERE outcome = 'cancelled') AS cancelled,
    count(*) FILTER (WHERE outcome = 'skipped') AS skipped,
    count(*) FILTER (WHERE outcome = 'retry') AS retries,
    count(*) FILTER (WHERE outcome = 'other') AS other,
    count(seconds) FILTER (WHERE outcome = 'success') AS timed,
    percentile_disc(0.50) WITHIN GROUP (ORDER BY seconds) FILTER (WHERE outcome = 'success') AS p50,
    percentile_disc(0.95) WITHIN GROUP (ORDER BY seconds) FILTER (WHERE outcome = 'success') AS p95
  FROM lab.observations GROUP BY series
)
SELECT series, samples, passed, failed,
       round(100.0 * failed / nullif(passed + failed, 0), 2) AS failure_pct,
       cancelled, skipped, retries, other, timed, p50,
       CASE WHEN timed >= 20 THEN p95 END AS p95
FROM totals;

-- One row per merged PR even for shared changes and repeated workflow events.
CREATE VIEW github_pulls AS
WITH latest AS (
  SELECT DISTINCT ON (pr, head, series) pr, head, series,
    CASE WHEN outcome = 'success' AND seconds IS NOT NULL THEN seconds::text || 's'
         ELSE outcome END AS result
  FROM lab.observations
  WHERE series IN ('Verify', 'Bazel', 'Preflight') AND pr IS NOT NULL
  ORDER BY pr, head, series, created_ms DESC, run_id DESC
)
SELECT p.pull_request_key AS pr, p.head_commit_sha AS head,
       p.component AS impact, p.merged_date AS merged,
       round(extract(epoch FROM p.merged_date - p.created_date) / 3600, 2) AS hours,
       max(result) FILTER (WHERE series = 'Verify') AS verify,
       max(result) FILTER (WHERE series = 'Bazel') AS bazel,
       max(result) FILTER (WHERE series = 'Preflight') AS preflight
FROM pull_requests p
LEFT JOIN latest l ON l.head = p.head_commit_sha AND l.pr = p.pull_request_key
WHERE p.status = 'MERGED'
GROUP BY p.pull_request_key, p.head_commit_sha, p.component, p.merged_date, p.created_date;

CREATE VIEW github_failures AS
SELECT series, run_id, head, pr, seconds FROM lab.observations WHERE outcome = 'failure';

GRANT SELECT ON github_metrics, github_pulls, github_failures TO report;
