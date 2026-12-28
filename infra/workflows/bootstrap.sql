-- One-time, owner-only psql session on a fresh pair of databases.
-- Supply a new dedicated high-entropy SQL_PASSWORD via a private environment.
-- Stop at the first pre-existing role or database. Reconcile before retrying.
\set ON_ERROR_STOP on
\getenv credential SQL_PASSWORD
BEGIN;
CREATE ROLE careflow_temporal LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'credential';
GRANT careflow_temporal TO CURRENT_USER;
COMMIT;
CREATE DATABASE careflow_history OWNER careflow_temporal;
REVOKE ALL ON DATABASE careflow_history FROM PUBLIC;
CREATE DATABASE careflow_visibility OWNER careflow_temporal;
REVOKE ALL ON DATABASE careflow_visibility FROM PUBLIC;
REVOKE careflow_temporal FROM CURRENT_USER;
