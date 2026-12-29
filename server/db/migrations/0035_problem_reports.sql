-- "Report a problem": what someone wrote to the people who run EA Meet, for the console's
-- Agents page and by email (server/src/problems.mjs). Cleared after 90 days, like the other notes.
create table app.problem_reports (
  id         uuid primary key default gen_random_uuid(),
  at         timestamptz not null default now(),
  company_id uuid references public.companies (id) on delete cascade,
  user_id    uuid references app.users (id) on delete set null,
  guest_name text,                       -- a guest in a call, who has no account
  topic      text not null check (topic in ('call', 'sound', 'video', 'messages', 'files', 'alerts', 'signin', 'other')),
  words      text not null check (length(words) between 3 and 2000),
  device     text not null default '',
  details    text not null default '' check (length(details) <= 8000), -- technical, only if they agreed to send it
  done_at    timestamptz
);
create index problem_reports_at on app.problem_reports (at desc);
create index problem_reports_company on app.problem_reports (company_id);
create index problem_reports_user on app.problem_reports (user_id);
