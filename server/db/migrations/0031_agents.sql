-- What EA Meet's automatic helpers did, for the console's Agents page (docs/CONSOLE.md):
-- emails sent or refused, helpers that stopped working, and how well calls went.
-- Never what anyone wrote, said or shared. Cleared after 90 days (server/src/agents.mjs).

-- The last run of each helper that works by the clock.
create table app.helper_runs (
  helper text primary key,
  at     timestamptz not null default now(),
  ok     boolean not null,
  note   text not null default '',
  ok_at  timestamptz            -- the last time it worked
);

-- One line per email, and per change from working to not working and back.
create table app.helper_events (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  helper     text not null,
  company_id uuid references public.companies (id) on delete cascade,
  ok         boolean not null,
  kind       text not null default '',  -- for an email: which one (server/src/mail.mjs)
  note       text not null default ''   -- what went wrong; for an email also who it was for
);
create index helper_events_at on app.helper_events (at desc);
create index helper_events_company on app.helper_events (company_id);

-- How a call went for one person in it, as their app saw it. It doesn't say who.
create table app.call_reports (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  call_id    uuid not null references public.calls (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  guest      boolean not null,
  device     text not null,
  seconds    integer not null,   -- how long they were in the call
  people     integer not null,   -- how many others they met there
  failed     integer not null,   -- with how many of them it never connected
  cut        integer not null,   -- the longest time without a connection, in seconds
  rough      integer not null,   -- how long the line was poor, in seconds
  no_mic     boolean not null
);
create index call_reports_at on app.call_reports (at desc);
create index call_reports_call on app.call_reports (call_id);
create index call_reports_company on app.call_reports (company_id);
