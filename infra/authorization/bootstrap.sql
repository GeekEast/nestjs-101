-- One-time Dev operator session connected to the application database.
-- Supply distinct random values with statement echo disabled. Never reuse a login.
\set ON_ERROR_STOP on
\getenv graph GRAPH_PASSWORD
\getenv projector PROJECTOR_PASSWORD
BEGIN;
CREATE ROLE careflow_graph LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 10 PASSWORD :'graph';
CREATE ROLE careflow_projection LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 4 PASSWORD :'projector';
GRANT CONNECT ON DATABASE careflow TO careflow_projection;
GRANT careflow_graph TO CURRENT_USER;
COMMIT;
CREATE DATABASE careflow_graph OWNER careflow_graph;
REVOKE ALL ON DATABASE careflow_graph FROM PUBLIC;
REVOKE careflow_graph FROM CURRENT_USER;
