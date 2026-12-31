-- The console's client side: bringing a new client on board, activating and pausing clients
-- by whether they have paid, and counting activity.
--
-- As in 0015, the platform owner sees names, numbers and orders, never messages or files.

alter table public.companies
  add column pause_reason text check (pause_reason in ('manual', 'unpaid')),
  add column grace_until  timestamptz,                -- not paused for non-payment before this
  add column reminded_for timestamptz,                -- the end date the "ends soon" email was about
  add column notes        text not null default '' check (char_length(notes) <= 2000); -- the owner's own, clients never see them
update public.companies set pause_reason = 'manual' where suspended_at is not null;

-- Pausing by itself is off until the platform owner turns it on.
alter table app.platform_settings
  add column auto_pause boolean not null default false,
  add column grace_days integer not null default 7 check (grace_days between 0 and 90);

-- Who used EA Meet on which day (just that, for counting). Filled by the server from now on;
-- the days before are worked out from messages and calls.
create table app.active_days (
  day     date not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  primary key (day, user_id)
);
insert into app.active_days (day, user_id)
select (created_at at time zone 'UTC')::date, author_id from public.messages where created_at > now() - interval '90 days'
union select (joined_at at time zone 'UTC')::date, user_id from public.call_participants where joined_at > now() - interval '90 days'
union select (last_used_at at time zone 'UTC')::date, user_id from app.sessions
on conflict do nothing;
create index messages_created on public.messages (created_at);
create index calls_started on public.calls (started_at);

-- ---------------------------------------------------------------- Paused, and why

create function app.paused_text(c public.companies) returns text
language sql immutable set search_path = '' as $$
  select case when c.pause_reason = 'unpaid'
    then 'This company’s account is paused because its plan has ended. A company admin can renew it under Company and billing.'
    else 'This company’s account is paused. Contact EA Meet.' end;
$$;

-- The three checks of 0015, now saying why.
create or replace function app.check_room(co uuid, who uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.companies;
  top integer;
begin
  select * into c from public.companies where id = co for update; -- one at a time, so the limit holds
  if c.house or (who is not null and app.in_company(co, who)) then return; end if;
  -- The first person always gets in, even with a trial of 0 days: they have to reach the billing page.
  if app.company_people(co) = 0 then return; end if;
  case app.company_state(c)
    when 'suspended' then raise exception '%', app.paused_text(c);
    when 'ended' then raise exception 'The plan has ended. A company admin can choose one under Company and billing.';
    else null;
  end case;
  top := app.people_limit(c);
  if top is not null and app.company_people(co) >= top then
    raise exception 'Your plan covers % people. A company admin can add more under Company and billing.', top;
  end if;
end $$;

create or replace function app.on_write_check_paused() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c public.companies := app.company_of_conversation(new.conversation_id);
begin
  if c.suspended_at is not null then raise exception '%', app.paused_text(c); end if;
  return new;
end $$;

create or replace function app.on_file_check_space() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  c public.companies := app.company_of_conversation(new.conversation_id);
  gb integer := app.storage_limit(c);
begin
  if c.house then return new; end if;
  case app.company_state(c)
    when 'suspended' then raise exception '%', app.paused_text(c);
    when 'ended' then raise exception 'The plan has ended, so new files can’t be shared. A company admin can choose a plan under Company and billing.';
    else null;
  end case;
  perform 1 from public.companies where id = c.id for update;
  if app.company_storage(c.id) + new.size > gb::bigint * 1073741824 then
    raise exception 'Your company has used its % GB of file storage. Delete some files or choose a bigger plan.', gb;
  end if;
  return new;
end $$;

-- When what they paid for, or the trial, ends or ended.
create function app.ends_at(c public.companies) returns timestamptz
language sql immutable set search_path = '' as $$
  select case when c.house then null else greatest(c.trial_ends_at, c.paid_until) end;
$$;

-- Where a client stands with paying: paid | trial | overdue (paid before, not now) | trial_over (never paid)
create function app.payment_state(c public.companies) returns text
language sql stable set search_path = '' as $$
  select case
    when c.house then 'paid'
    when c.paid_until > now() then 'paid'
    when c.trial_ends_at > now() then 'trial'
    when c.paid_until is not null then 'overdue'
    else 'trial_over' end;
$$;

-- The person to write to about a company: whoever registered it, else its first admin.
create function app.company_contact(co uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select m.user_id from public.workspace_members m join public.workspaces w on w.id = m.workspace_id join public.companies c on c.id = w.company_id
  where c.id = co and m.role = 'admin'
  order by m.user_id is not distinct from c.created_by desc, m.joined_at limit 1;
$$;

-- Pauses every client whose plan ended more than the agreed days ago. Returns who to tell.
create function app.pause_unpaid() returns table (company_id uuid, name text, email text)
language sql volatile security definer set search_path = '' as $$
  with due as (
    update public.companies c set suspended_at = now(), pause_reason = 'unpaid'
    from app.platform_settings s
    where s.auto_pause and not c.house and app.company_state(c) = 'ended'
      and greatest(app.ends_at(c) + make_interval(days => s.grace_days), c.grace_until) < now()
    returning c.id, c.name
  )
  select due.id, due.name, p.email from due left join public.profiles p on p.id = app.company_contact(due.id);
$$;

-- Clients whose plan or trial ends within a week and who weren't told yet. Marks them as told.
create function app.ending_soon() returns table (company_id uuid, name text, email text, ends_at timestamptz, trial boolean)
language sql volatile security definer set search_path = '' as $$
  with due as (
    update public.companies c set reminded_for = app.ends_at(c)
    from app.platform_settings s
    where s.auto_pause and not c.house and app.company_state(c) in ('trial', 'active')
      and app.ends_at(c) < now() + interval '7 days' and c.reminded_for is distinct from app.ends_at(c)
    returning c.id, c.name, c.paid_until, c.reminded_for
  )
  select due.id, due.name, p.email, due.reminded_for, due.paid_until is null
  from due left join public.profiles p on p.id = app.company_contact(due.id);
$$;

create function public.platform_set_auto_pause(on_ boolean, days integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.must_be_owner();
  if days is null or days not between 0 and 90 then raise exception 'Choose between 0 and 90 days.'; end if;
  -- Turned on just now: clients whose plan ended long ago still get the agreed days (at least one).
  if on_ and not (select auto_pause from app.platform_settings) then
    update public.companies c set grace_until = greatest(c.grace_until, now() + make_interval(days => greatest(days, 1))) where app.company_state(c) = 'ended';
  end if;
  update app.platform_settings set auto_pause = coalesce(on_, false), grace_days = days;
end $$;

create or replace function public.platform_company_action(co uuid, action text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.must_be_owner();
  if exists (select 1 from public.companies where id = co and house) then raise exception 'This company runs EA Meet and can’t be changed here'; end if;
  if action = 'pause' then update public.companies set suspended_at = now(), pause_reason = 'manual' where id = co;
  -- Activated by hand while nothing is paid: it isn't paused again before the agreed days have passed.
  elsif action = 'resume' then
    update public.companies set suspended_at = null, pause_reason = null,
      grace_until = now() + make_interval(days => greatest((select grace_days from app.platform_settings), 1))
    where id = co;
  -- More trial time is no use to a client that stays paused for not paying.
  elsif action = 'extend_trial' then
    update public.companies set trial_ends_at = greatest(coalesce(trial_ends_at, now()), now()) + interval '14 days',
      suspended_at = case when pause_reason = 'unpaid' then null else suspended_at end,
      pause_reason = case when pause_reason = 'unpaid' then null else pause_reason end
    where id = co;
  else raise exception 'Unknown action'; end if;
  if not found then raise exception 'That company no longer exists'; end if;
end $$;

-- The money arrived: the plan starts, or continues from where the last payment ends. A client
-- that was paused for not paying is active again at once; one paused by hand stays paused.
create or replace function public.platform_mark_paid(order_id uuid, reference text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  till timestamptz;
begin
  perform app.must_be_owner();
  select * into o from public.orders where id = order_id for update;
  if o.id is null or o.status <> 'open' then raise exception 'That order is not waiting for payment'; end if;
  update public.companies set plan_id = o.plan_id, seats = o.people,
    paid_until = greatest(coalesce(paid_until, now()), now()) + make_interval(months => o.months),
    suspended_at = case when pause_reason = 'unpaid' then null else suspended_at end,
    pause_reason = case when pause_reason = 'unpaid' then null else pause_reason end
  where id = o.company_id returning paid_until into till;
  update public.orders set status = 'paid', paid_at = now(), reference = nullif(btrim(platform_mark_paid.reference), ''), paid_until = till
  where id = o.id returning * into o;
  return app.order_json(o);
end $$;

-- A payment the client didn't order in the app first (agreed by phone, for example).
create function public.platform_record_payment(co uuid, plan text, people integer, months integer, amount numeric, reference text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p public.plans;
  c public.companies;
  o public.orders;
begin
  perform app.must_be_owner();
  select * into c from public.companies where id = co for update;
  if c.id is null or c.house then raise exception 'Choose a client company.'; end if;
  select * into p from public.plans where id = plan;
  if p.id is null then raise exception 'Choose a plan.'; end if;
  if months is null or months not in (1, 3, 6, 12) then raise exception 'Choose 1, 3, 6 or 12 months.'; end if;
  if people is null or people not between 1 and 100000 then raise exception 'Enter how many people they paid for.'; end if;
  if people < app.company_people(co) then raise exception '% already has % people. Enter at least that many.', c.name, app.company_people(co); end if;
  if p.max_people is not null and people > p.max_people then raise exception '% covers up to % people. Choose a bigger plan.', p.name, p.max_people; end if;
  if amount is null or amount < 0 or amount > 999999999 then raise exception 'Enter the amount received.'; end if;
  update public.orders set status = 'cancelled' where company_id = co and status = 'open'; -- this payment replaces it
  insert into public.orders (company_id, plan_id, people, months, unit_price, currency, amount, created_by)
  values (co, p.id, people, months, round(amount / (people * months), 2), (select currency from app.platform_settings), amount, app.company_contact(co))
  returning * into o;
  return public.platform_mark_paid(o.id, reference);
end $$;

-- ---------------------------------------------------------------- A new client, set up by the platform owner

-- Makes the company, its first workspace and channels, with "admin" (an account that exists)
-- in charge. The owner does not become a member. Called by the server only.
create function app.onboard_company(admin uuid, company_name text, country text, size text, plan text, trial_days integer, channels text[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  nm text := btrim(regexp_replace(coalesce(company_name, ''), '\s+', ' ', 'g'));
  co uuid;
  ws uuid;
begin
  if char_length(nm) not between 2 and 60 then raise exception 'Enter the company’s name (2 to 60 characters).'; end if;
  if nm ~* '://|www\.|[<>@/\\]' then raise exception 'Use the company’s name only, without a web address.'; end if;
  if exists (select 1 from public.companies where lower(name) = lower(nm)) then raise exception 'There is already a company called %.', nm; end if;
  if not exists (select 1 from public.plans where id = plan) then raise exception 'Choose a plan.'; end if;
  if trial_days is null or trial_days not between 0 and 365 then raise exception 'Choose a trial of 0 to 365 days.'; end if;
  insert into public.companies (name, country, size, plan_id, trial_ends_at, created_by)
  values (nm, nullif(btrim(onboard_company.country), ''), nullif(btrim(onboard_company.size), ''), plan, now() + make_interval(days => trial_days), admin)
  returning id into co;
  insert into public.workspaces (name, company_id, created_by) values (nm, co, admin) returning id into ws;
  insert into public.conversations (workspace_id, kind, name, topic, created_by)
  values (ws, 'channel', 'general', 'Announcements and chat for everyone here.', admin);
  insert into public.conversations (workspace_id, kind, name, created_by)
  select distinct ws, 'channel', n, admin from unnest(channels) n where n <> 'general';
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, admin, 'admin');
  update public.conversation_members set role = 'admin'
  where user_id = admin and conversation_id in (select id from public.conversations where workspace_id = ws);
  return ws;
end $$;

-- ---------------------------------------------------------------- Numbers for the console (called by the server only)

create function app.console_clients() returns jsonb
language sql stable security definer set search_path = '' as $$
  with people as (
    select w.company_id as co, m.user_id, bool_or(m.role = 'admin') as admin from public.workspace_members m join public.workspaces w on w.id = m.workspace_id group by 1, 2
  ), used as (
    select p.co, max(a.day) as last_day, count(distinct a.user_id) filter (where a.day > current_date - 7) as active7, count(distinct a.user_id) as active30
    from people p join app.active_days a on a.user_id = p.user_id and a.day > current_date - 30 group by 1
  ), joined as (
    select p.co, count(*) filter (where u.password_set or u.last_sign_in_at is not null) as n,
      bool_or(p.admin and (u.password_set or u.last_sign_in_at is not null)) as admin
    from people p join app.users u on u.id = p.user_id group by 1
  ), msgs as (
    select w.company_id as co, count(*) filter (where m.created_at > now() - interval '7 days') as d7, count(*) as d30
    from public.messages m join public.conversations c on c.id = m.conversation_id join public.workspaces w on w.id = c.workspace_id
    where m.created_at > now() - interval '30 days' group by 1
  ), talk as (
    select w.company_id as co, count(*) as d30, coalesce(sum(extract(epoch from coalesce(k.ended_at, now()) - k.started_at)) / 60, 0)::int as minutes
    from public.calls k join public.conversations c on c.id = k.conversation_id join public.workspaces w on w.id = c.workspace_id
    where k.started_at > now() - interval '30 days' group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'country', c.country, 'size', c.size, 'house', c.house, 'notes', c.notes, 'created_at', c.created_at,
      'state', app.company_state(c), 'payment', app.payment_state(c), 'pause_reason', c.pause_reason, 'ends_at', app.ends_at(c), 'grace_until', c.grace_until,
      'plan_id', c.plan_id, 'plan', (select name from public.plans where id = c.plan_id),
      'people', app.company_people(c.id), 'people_limit', app.people_limit(c), 'storage_used', app.company_storage(c.id), 'storage_gb', app.storage_limit(c),
      'contact', p.email, 'contact_name', p.full_name,
      'last_day', used.last_day, 'active7', coalesce(used.active7, 0), 'active30', coalesce(used.active30, 0),
      'messages7', coalesce(msgs.d7, 0), 'messages30', coalesce(msgs.d30, 0), 'calls30', coalesce(talk.d30, 0), 'minutes30', coalesce(talk.minutes, 0),
      'open_order', (select app.order_json(o) from public.orders o where o.company_id = c.id and o.status = 'open'),
      'setup', jsonb_build_object(
        'admin_in', coalesce(joined.admin, false), 'invited', app.company_people(c.id) > 1, 'team_in', coalesce(joined.n, 0) > 1,
        'message', exists (select 1 from public.messages m join public.conversations v on v.id = m.conversation_id join public.workspaces w on w.id = v.workspace_id where w.company_id = c.id),
        'call', exists (select 1 from public.calls k join public.conversations v on v.id = k.conversation_id join public.workspaces w on w.id = v.workspace_id where w.company_id = c.id),
        'paid', c.paid_until is not null))
    order by c.house desc, c.created_at desc), '[]'::jsonb)
  from public.companies c
  left join used on used.co = c.id left join joined on joined.co = c.id left join msgs on msgs.co = c.id left join talk on talk.co = c.id
  left join public.profiles p on p.id = app.company_contact(c.id);
$$;

-- People, messages and calls for each of the last 30 days: one company, or everyone (null).
create function app.console_days(only_co uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  with days as (select d::date as day from generate_series(current_date - 29, current_date, interval '1 day') d),
  used as (
    select a.day, count(*) as n from app.active_days a
    where a.day > current_date - 30 and (only_co is null or app.in_company(only_co, a.user_id)) group by 1
  ), msgs as (
    select (m.created_at at time zone 'UTC')::date as day, count(*) as n
    from public.messages m join public.conversations c on c.id = m.conversation_id join public.workspaces w on w.id = c.workspace_id
    where m.created_at > now() - interval '31 days' and (only_co is null or w.company_id = only_co) group by 1
  ), talk as (
    select (k.started_at at time zone 'UTC')::date as day, count(*) as n
    from public.calls k join public.conversations c on c.id = k.conversation_id join public.workspaces w on w.id = c.workspace_id
    where k.started_at > now() - interval '31 days' and (only_co is null or w.company_id = only_co) group by 1
  )
  select jsonb_agg(jsonb_build_object('day', days.day, 'people', coalesce(used.n, 0), 'messages', coalesce(msgs.n, 0), 'calls', coalesce(talk.n, 0)) order by days.day)
  from days left join used using (day) left join msgs using (day) left join talk using (day);
$$;

create function app.console_people(co uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.j order by x.admin desc, x.name), '[]'::jsonb) from (
    select bool_or(m.role = 'admin') as admin, p.full_name as name, jsonb_build_object('id', p.id, 'name', p.full_name, 'email', p.email,
      'admin', bool_or(m.role = 'admin'), 'joined', u.password_set or u.last_sign_in_at is not null,
      'last_day', (select max(day) from app.active_days a where a.user_id = p.id)) as j
    from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
    join public.profiles p on p.id = m.user_id join app.users u on u.id = p.id
    where w.company_id = co group by p.id, p.full_name, p.email, u.password_set, u.last_sign_in_at
  ) x;
$$;

create function app.console_orders(co uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(app.order_json(o) order by o.number desc), '[]'::jsonb) from public.orders o where o.company_id = co;
$$;

revoke execute on all functions in schema app from public;
grant execute on function app.uid() to public;
revoke execute on function public.platform_set_auto_pause(boolean, integer), public.platform_record_payment(uuid, text, integer, integer, numeric, text) from public;
grant execute on function public.platform_set_auto_pause(boolean, integer), public.platform_record_payment(uuid, text, integer, integer, numeric, text) to ea_user;
