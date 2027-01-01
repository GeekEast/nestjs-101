-- As the lake owner, after the DevLake migrations and trace.sql.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO careflow_trace, careflow_report;
GRANT USAGE ON SCHEMA lab TO careflow_trace;
GRANT SELECT, INSERT, UPDATE (observation, progress, analysis, migration, failed_at, api_ready, worker_ready, relay_ready, projection_ready) ON lab.phases TO careflow_trace;
GRANT SELECT ON public.release_trace TO careflow_trace, careflow_report;
GRANT SELECT ON public.release_recovery, public.release_monitor TO careflow_report;
GRANT SELECT, INSERT, UPDATE ON lab.observer TO careflow_trace;

-- Owner only. Fixed scope and cutoff, no dynamic SQL. Never grant DELETE to the reporter.
CREATE OR REPLACE FUNCTION lab.prune_history() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE expired text[];
  sources text[];
  history text;
  cutoff timestamptz := now() - interval '90 days';
BEGIN
  SELECT 'webhook:' || id INTO STRICT history FROM public._tool_webhook_connections WHERE name='github-history';
  SELECT array_agg(pin),array_agg(source) INTO expired,sources FROM (
    SELECT f.pin,f.source FROM lab.phases f
    JOIN public.pull_requests p ON p.merge_commit_sha=f.pin AND p.base_repo_id=history
    WHERE p.merged_date < cutoff AND p.status='MERGED' AND f.pin ~ '^[0-9a-f]{40}$'
    ORDER BY p.merged_date LIMIT 100
  ) old;
  IF expired IS NULL THEN RETURN 0; END IF;
  WITH owned AS (
    SELECT d.id,d.cicd_scope_id FROM public.cicd_deployments d
    JOIN public._tool_webhook_connections w ON d.cicd_scope_id='webhook:'||w.id AND w.name=d.name
    JOIN lab.phases f ON d.id='dev:'||f.portal||':'||f.pin AND d.name=f.portal
    WHERE f.pin=ANY(expired) AND d.environment='DEVELOPMENT' AND d.started_date < cutoff
      AND f.portal IN ('api','patient','clinician','support')
  ), child AS (
    DELETE FROM public.cicd_deployment_commits c USING owned x
    WHERE c.cicd_scope_id=x.cicd_scope_id AND c.cicd_deployment_id=x.id
  )
  DELETE FROM public.cicd_deployments d USING owned x WHERE d.id=x.id AND d.cicd_scope_id=x.cicd_scope_id;
  DELETE FROM lab.phases WHERE pin=ANY(expired);
  DELETE FROM public.pull_requests p WHERE p.base_repo_id=history AND p.merged_date < cutoff
    AND p.merge_commit_sha=ANY(expired||sources)
    AND NOT EXISTS (SELECT FROM lab.phases f WHERE p.merge_commit_sha IN (f.source,f.pin));
  RETURN cardinality(expired);
EXCEPTION WHEN no_data_found THEN RETURN 0;
END $$;
REVOKE ALL ON FUNCTION lab.prune_history() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lab.prune_history() TO careflow_trace;
