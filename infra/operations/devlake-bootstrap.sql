-- Once, from a private operator session. The application is never a grant target.
\set ON_ERROR_STOP on
\getenv owner_password LAKE_PASSWORD
\getenv writer_password TRACE_PASSWORD
\getenv reader_password REPORT_PASSWORD
BEGIN;
CREATE ROLE careflow_lake LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 6 PASSWORD :'owner_password';
CREATE ROLE careflow_trace LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 1 PASSWORD :'writer_password';
CREATE ROLE careflow_report LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 2 PASSWORD :'reader_password';
ALTER ROLE careflow_report SET default_transaction_read_only = on;
ALTER ROLE careflow_report SET statement_timeout = '10s';
GRANT careflow_lake TO CURRENT_USER;
COMMIT;
CREATE DATABASE careflow_lake OWNER careflow_lake;
REVOKE ALL ON DATABASE careflow_lake FROM PUBLIC;
GRANT CONNECT ON DATABASE careflow_lake TO careflow_trace, careflow_report;
REVOKE careflow_lake FROM CURRENT_USER;
