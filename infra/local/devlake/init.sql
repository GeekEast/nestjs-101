\getenv lake_password LAKE_PASSWORD
\getenv view_password VIEW_PASSWORD
CREATE ROLE lake LOGIN PASSWORD :'lake_password';
CREATE ROLE report LOGIN PASSWORD :'view_password';
REVOKE ALL ON DATABASE lake FROM PUBLIC;
GRANT CONNECT ON DATABASE lake TO lake, report;
GRANT CREATE, USAGE ON SCHEMA public TO lake;
GRANT USAGE ON SCHEMA public TO report;
