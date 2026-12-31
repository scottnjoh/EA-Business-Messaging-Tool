-- Phone alerts: where to send them. One row per phone that turned them on.
create table app.push_subs (
  endpoint   text primary key,        -- the address its browser gave (Google, Apple, Mozilla or Microsoft)
  user_id    uuid not null references app.users (id) on delete cascade,
  session    text not null references app.sessions (token_hash) on delete cascade, -- signing out ends the alerts
  p256dh     text not null,           -- the phone's keys: only that phone can read what is sent
  auth       text not null,
  level      text not null check (level in ('all', 'mentions', 'none')),
  created_at timestamptz not null default now()
);
create index push_subs_user on app.push_subs (user_id);
create index push_subs_session on app.push_subs (session);
revoke all on app.push_subs from public, ea_user;
