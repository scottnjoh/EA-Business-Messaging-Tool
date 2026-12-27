-- Changing a password asks for the current one, unless the person has just shown that the
-- email address is theirs (a reset link, a sign-in link or an emailed code).
alter table app.sessions add column email_proof_at timestamptz;
comment on column app.sessions.email_proof_at is 'Signed in through an email just now: may choose a new password without the old one, for an hour';
