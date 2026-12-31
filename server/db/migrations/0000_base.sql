-- EA Meet's own database, on plain PostgreSQL (version 14 or newer).
--
-- Two database roles are used:
--   * the server's own login role (whoever runs these files). It owns every table, so the
--     row level security rules below do not limit it. Only the EA Meet server uses it.
--   * ea_user: what the server switches to for everything a signed-in person asks for.
--     It can only do what the grants and row level security rules allow.
-- The server tells the database who is asking by setting "app.user_id" for the length of
-- one request; app.uid() reads it back (the rules use it everywhere).

-- Names, messages and file names use every alphabet and emoji, so the database must store UTF-8.
do $$ begin
  if (select pg_encoding_to_char(encoding) from pg_database where datname = current_database()) <> 'UTF8' then
    raise exception 'This database is not UTF-8. Create it again with: create database ... encoding ''UTF8'' template template0 (see server/deploy/create-db.sql).';
  end if;
end $$;

create extension if not exists pgcrypto; -- bcrypt password hashes

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'ea_user') then
    create role ea_user nologin;
  end if;
  if not pg_has_role(current_user, 'ea_user', 'member') then
    execute format('grant ea_user to %I', current_user);
  end if;
exception when insufficient_privilege then
  raise exception 'The ea_user role is missing. Run server/deploy/create-db.sql once as the postgres administrator.';
end $$;

create schema if not exists app;
grant usage on schema app to ea_user;
grant usage on schema public to ea_user;

-- Who is asking (null when it is the server itself).
create function app.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('app.user_id', true), '')::uuid
$$;
grant execute on function app.uid() to public;

-- Accounts. Invite-only: rows are only ever added by the server (an admin's invite, or the
-- owner's first account from the command line).
create table app.users (
  id              uuid primary key default gen_random_uuid(),
  email           text not null check (email = lower(btrim(email)) and char_length(email) between 3 and 254),
  password_hash   text,                       -- bcrypt; null until the person chooses a password
  password_set    boolean not null default false,
  full_name       text,                       -- only used to name the profile when the account is made
  invited_at      timestamptz,
  last_sign_in_at timestamptz,
  created_at      timestamptz not null default now()
);
create unique index users_email on app.users (email);

-- Sign-in sessions. The app holds a random token; only its SHA-256 is stored here, so a
-- copy of the database cannot be used to sign in as someone.
create table app.sessions (
  token_hash   text primary key,
  user_id      uuid not null references app.users (id) on delete cascade,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at   timestamptz not null,
  user_agent   text
);
create index sessions_user on app.sessions (user_id);

-- One-time links and codes sent by email: invites, password resets and sign-in links.
create table app.email_tokens (
  token_hash text primary key,               -- SHA-256 of the token in the link
  user_id    uuid not null references app.users (id) on delete cascade,
  kind       text not null check (kind in ('invite', 'recovery', 'signin')),
  code_hash  text,                           -- SHA-256 of the 6-digit code (sign-in emails only)
  attempts   smallint not null default 0,    -- wrong codes tried
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at    timestamptz
);
create index email_tokens_user on app.email_tokens (user_id, kind, created_at desc);

-- Nothing in the app schema is readable by ea_user (no grants on its tables).
