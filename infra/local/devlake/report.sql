-- The reader can query this projection only. Keep plugin settings and raw payloads private.
SET ROLE lake;
CREATE VIEW portal_releases AS
SELECT d.name AS portal,
       c.commit_sha AS source,
       split_part(d.id, ':', 3) AS pin,
       to_char(d.started_date AT TIME ZONE 'UTC', 'HH24:MI:SS') AS merged,
       to_char(d.finished_date AT TIME ZONE 'UTC', 'HH24:MI:SS') AS observed,
       extract(epoch FROM d.finished_date - d.started_date)::int AS elapsed
FROM cicd_deployments d
JOIN cicd_deployment_commits c
  ON c.cicd_deployment_id = d.id AND c.cicd_scope_id = d.cicd_scope_id
WHERE d.environment = 'DEVELOPMENT' AND c.environment = d.environment
  AND d.result = 'SUCCESS' AND c.result = 'SUCCESS'
  AND d.finished_date >= d.started_date;
GRANT SELECT ON portal_releases TO report;
