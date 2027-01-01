-- As the lake owner, after the DevLake migrations and trace.sql.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO careflow_trace, careflow_report;
GRANT USAGE ON SCHEMA lab TO careflow_trace;
GRANT SELECT, INSERT, UPDATE (observation, progress, analysis) ON lab.phases TO careflow_trace;
GRANT SELECT ON public.release_trace TO careflow_trace, careflow_report;
