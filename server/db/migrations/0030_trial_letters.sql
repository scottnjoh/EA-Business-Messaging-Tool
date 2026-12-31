-- Emails that go out by themselves around a free trial (docs/COMPANIES.md): the platform owner
-- learns of a new company, and its first admin gets help at the start, after a week, and once
-- the trial is over without a payment. Each goes out once.
create table app.trial_letters (
  company_id uuid primary key references public.companies (id) on delete cascade,
  key        uuid not null default gen_random_uuid(),   -- in the "no more of these" link
  stopped_at timestamptz,
  told_at    timestamptz,                               -- the owner knows about this company
  start_at   timestamptz,
  guest_at   timestamptz,
  after_at   timestamptz
);
-- Companies that are already here get none of them.
insert into app.trial_letters (company_id, told_at, start_at, guest_at, after_at) select id, now(), now(), now(), now() from public.companies;

-- The letters to send now, marked as sent.
create function app.letters_due() returns table (letter text, company_id uuid, name text, country text, size text, email text, person text, ends_at timestamptz, key uuid)
language plpgsql volatile security definer set search_path = '' as $$
begin
  insert into app.trial_letters (company_id) select c.id from public.companies c where not c.house on conflict do nothing;
  return query
  with due as (
    select l.company_id as co,
      l.told_at is null as tell,
      case
        when l.stopped_at is not null or c.suspended_at is not null then null
        when app.payment_state(c) = 'trial' and l.start_at is null and c.created_at < now() - interval '1 hour' then 'start'
        when app.payment_state(c) = 'trial' and l.start_at < now() - interval '1 day' and l.guest_at is null and c.created_at < now() - interval '6 days' then 'guest'
        when app.payment_state(c) = 'trial_over' and l.after_at is null and c.trial_ends_at between now() - interval '7 days' and now() - interval '1 day' then 'after'
      end as next
    from app.trial_letters l join public.companies c on c.id = l.company_id
    where not c.house
    for update of l
  ), marked as (
    update app.trial_letters l set
      told_at = coalesce(l.told_at, now()),
      start_at = case when d.next = 'start' then now() else l.start_at end,
      guest_at = case when d.next = 'guest' then now() else l.guest_at end,
      after_at = case when d.next = 'after' then now() else l.after_at end
    from due d where l.company_id = d.co and (d.tell or d.next is not null)
    returning l.company_id as co, l.key as k, d.tell, d.next
  )
  select x.what, c.id, c.name, c.country, c.size, p.email, p.full_name, c.trial_ends_at, m.k
  from marked m join public.companies c on c.id = m.co
  left join public.profiles p on p.id = app.company_contact(c.id)
  cross join lateral (values (case when m.tell then 'arrived' end), (m.next)) x (what)
  where x.what is not null;
end $$;

-- "No more of these": from the link in the letter. Says whether the link was right.
create function app.stop_letters(co uuid, k uuid) returns boolean
language sql volatile security definer set search_path = '' as $$
  with done as (update app.trial_letters set stopped_at = coalesce(stopped_at, now()) where company_id = co and key = k returning 1)
  select exists (select 1 from done);
$$;
