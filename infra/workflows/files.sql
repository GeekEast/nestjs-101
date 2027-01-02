-- One-time private Dev bootstrap. Supply a generated password as a psql variable on stdin.
\set ON_ERROR_STOP on
BEGIN;
CREATE ROLE careflow_files LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT
  CONNECTION LIMIT 4 PASSWORD :'files_password';
GRANT CONNECT ON DATABASE careflow TO careflow_files;
GRANT USAGE ON SCHEMA public TO careflow_files;
COMMIT;
