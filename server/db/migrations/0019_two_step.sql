-- Two-step sign-in: after the password (or an emailed link or code), a 6-digit code from an
-- authenticator app on the person's phone, or one of their recovery codes.
create table app.two_step (
  user_id   uuid primary key references app.users (id) on delete cascade,
  secret    text not null,             -- encrypted with a key made from FILE_SECRET (server/src/auth.mjs)
  last_step bigint not null default 0, -- the last code used, so no code works twice
  codes     text[] not null,           -- SHA-256 of the recovery codes that are left
  turned_on timestamptz not null default now()
);
revoke all on app.two_step from public, ea_user;
