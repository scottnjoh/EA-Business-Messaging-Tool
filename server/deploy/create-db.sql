-- Run ONCE, as the database's own administrator, to make EA Meet's database:
--
--   sudo -u postgres psql -v pw="'PUT-A-LONG-PASSWORD-HERE'" -f /opt/ea-meet/server/deploy/create-db.sql
--
-- Use the same password in DATABASE_URL in /etc/ea-meet/env. Make one with: openssl rand -hex 24
--
-- Two roles: "ea_meet" is the server's own sign-in and owns the tables; "ea_user" cannot sign
-- in at all. For every request the server steps down to ea_user, so the rules in
-- server/db/migrations decide what that one person may see and change.
\set ON_ERROR_STOP on
create role ea_user nologin;
create role ea_meet login password :pw in role ea_user;
-- UTF-8, so names, messages and file names in any alphabet (and emoji) are stored correctly.
create database ea_meet owner ea_meet encoding 'UTF8' template template0;
revoke all on database ea_meet from public;
