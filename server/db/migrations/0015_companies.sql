-- Companies: many client companies on one EA Meet, each kept apart.
--
-- A company owns one or more workspaces. Workspaces were already closed to outsiders (0008);
-- this file adds who pays for them, how many people and how much storage they may use, and
-- how a company joins:
--   * anyone with a confirmed email address can register a company and becomes its admin;
--   * the company starts with a free trial, then an admin orders a plan and pays for it;
--   * the platform owner sets the prices, confirms payments and can pause a company.
-- The company that runs EA Meet itself (the "house" company) has no trial, limits or bills.
--
-- The app never reads these tables directly: every read and change is a function that checks
-- who is asking. The platform owner sees names, numbers and orders, never messages or files.

-- ---------------------------------------------------------------- Tables

create table public.plans (
  id          text primary key check (id ~ '^[a-z0-9-]{2,30}$'),
  name        text not null check (char_length(btrim(name)) between 1 and 40),
  summary     text not null default '' check (char_length(summary) <= 160),
  price_month numeric(12, 2) check (price_month >= 0),   -- per person; null = not set yet ("ask us")
  max_people  integer check (max_people > 0),            -- null = no limit
  storage_gb  integer not null check (storage_gb between 1 and 100000),
  sort        smallint not null default 0,
  listed      boolean not null default true
);
-- Starting points. The platform owner changes them, and sets the prices, on the Platform page.
insert into public.plans (id, name, summary, max_people, storage_gb, sort) values
  ('starter', 'Starter', 'For a small team getting organised.', 10, 1, 1),
  ('business', 'Business', 'For a growing company with several teams.', 50, 5, 2),
  ('enterprise', 'Enterprise', 'For larger companies. We agree the details with you.', null, 20, 3);

create table app.platform_settings (
  only_one             boolean primary key default true check (only_one),
  signup_open          boolean not null default true,
  trial_days           integer not null default 30 check (trial_days between 0 and 365),
  -- A trial costs nothing, so it is smaller than any plan might be: it can't fill the server.
  trial_people         integer not null default 25 check (trial_people between 1 and 100000),
  trial_gb             integer not null default 1 check (trial_gb between 1 and 1000),
  currency             text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  payment_instructions text not null default '' check (char_length(payment_instructions) <= 2000),
  contact_email        text not null default '' check (char_length(contact_email) <= 254)
);
insert into app.platform_settings default values;

create table public.companies (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(btrim(name)) between 1 and 60),
  country       text check (char_length(country) <= 60),
  size          text check (char_length(size) <= 20),
  house         boolean not null default false,
  plan_id       text references public.plans (id),
  seats         integer check (seats > 0),               -- people paid for
  trial_ends_at timestamptz,
  paid_until    timestamptz,
  suspended_at  timestamptz,
  email_domain  text check (email_domain = lower(email_domain)),
  domain_join   boolean not null default false,          -- may people with that domain join by themselves?
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now()
);
create unique index companies_one_house on public.companies (house) where house;
create unique index companies_domain on public.companies (email_domain) where domain_join;

insert into public.companies (name, house)
values (coalesce((select name from public.workspaces order by created_at limit 1), 'EA Meet'), true);

create function app.house_company() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.companies where house;
$$;

-- Everything that exists today belongs to the house company.
alter table public.workspaces add column company_id uuid not null default app.house_company()
  references public.companies (id) on delete cascade;
create index workspaces_company on public.workspaces (company_id);

create table public.orders (
  id          uuid primary key default gen_random_uuid(),
  number      bigint generated always as identity (start with 1001) unique,
  company_id  uuid not null references public.companies (id) on delete cascade,
  plan_id     text not null references public.plans (id),
  people      integer not null check (people between 1 and 100000),
  months      integer not null check (months in (1, 3, 6, 12)),
  unit_price  numeric(12, 2) not null,
  currency    text not null,
  amount      numeric(14, 2) not null,
  status      text not null default 'open' check (status in ('open', 'paid', 'cancelled')),
  reference   text check (char_length(reference) <= 120),   -- how it was paid
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  paid_at     timestamptz,
  paid_until  timestamptz                                   -- what this payment covers, up to
);
create index orders_company on public.orders (company_id, created_at desc);
create unique index orders_one_open on public.orders (company_id) where status = 'open';

-- People an admin removed can't let themselves back in through the company's email domain.
create table app.company_blocks (
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  primary key (company_id, user_id)
);

-- Codes emailed to confirm an address before an account exists.
create table app.signup_codes (
  email      text primary key,
  code_hash  text not null,
  attempts   smallint not null default 0,
  expires_at timestamptz not null
);

-- Invitations for people who already use EA Meet with another company: they must say yes.
create table app.workspace_invites (
  token_hash   text primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  invited_by   uuid references public.profiles (id) on delete set null,
  expires_at   timestamptz not null,
  unique (workspace_id, user_id)
);

alter table public.plans enable row level security;
alter table public.companies enable row level security;
alter table public.orders enable row level security;
revoke all on public.plans, public.companies, public.orders from ea_user;

-- ---------------------------------------------------------------- Helpers (server side only)

-- active | trial | ended | suspended
create function app.company_state(c public.companies) returns text
language sql stable set search_path = '' as $$
  select case
    when c.house then 'active'
    when c.suspended_at is not null then 'suspended'
    when c.paid_until > now() then 'active'
    when c.trial_ends_at > now() then 'trial'
    else 'ended' end;
$$;

create function app.company_people(co uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(distinct m.user_id)::int from public.workspace_members m
  join public.workspaces w on w.id = m.workspace_id where w.company_id = co;
$$;

create function app.in_company(co uuid, who uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
                 where w.company_id = co and m.user_id = who);
$$;

create function app.company_storage(co uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(f.size), 0)::bigint from public.files f
  join public.conversations c on c.id = f.conversation_id join public.workspaces w on w.id = c.workspace_id
  where w.company_id = co and f.deleted_at is null;
$$;

-- How many people the company may have (null = no limit).
create function app.people_limit(c public.companies) returns integer
language sql stable security definer set search_path = '' as $$
  select case when c.house then null
    when c.paid_until > now() then c.seats
    else (select least(p.max_people, s.trial_people) from public.plans p, app.platform_settings s where p.id = c.plan_id) end;
$$;

-- How many GB of files it may keep (null = no limit).
create function app.storage_limit(c public.companies) returns integer
language sql stable security definer set search_path = '' as $$
  select case when c.house then null
    when c.paid_until > now() then (select p.storage_gb from public.plans p where p.id = c.plan_id)
    else (select least(p.storage_gb, s.trial_gb) from public.plans p, app.platform_settings s where p.id = c.plan_id) end;
$$;

-- Refuses, in words an admin can act on, when the company can't take one more person.
create function app.check_room(co uuid, who uuid default null) returns void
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
    when 'suspended' then raise exception 'This company’s account is paused. Contact EA Meet.';
    when 'ended' then raise exception 'The plan has ended. A company admin can choose one under Company and billing.';
    else null;
  end case;
  top := app.people_limit(c);
  if top is not null and app.company_people(co) >= top then
    raise exception 'Your plan covers % people. A company admin can add more under Company and billing.', top;
  end if;
end $$;

create function app.on_member_check_room() returns trigger
language plpgsql security definer set search_path = '' as $$
declare co uuid := (select company_id from public.workspaces where id = new.workspace_id);
begin
  perform app.check_room(co, new.user_id);
  delete from app.company_blocks where company_id = co and user_id = new.user_id; -- added back on purpose
  return new;
end $$;
create trigger workspace_member_room before insert on public.workspace_members
  for each row execute function app.on_member_check_room();

create function app.company_of_conversation(conv uuid) returns public.companies
language sql stable security definer set search_path = '' as $$
  select co.* from public.conversations c join public.workspaces w on w.id = c.workspace_id
  join public.companies co on co.id = w.company_id where c.id = conv;
$$;

-- A paused company can read what it has, but nothing new is written.
create function app.on_write_check_paused() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (app.company_of_conversation(new.conversation_id)).suspended_at is not null then
    raise exception 'This company’s account is paused. Contact EA Meet.';
  end if;
  return new;
end $$;
create trigger messages_paused before insert on public.messages for each row execute function app.on_write_check_paused();
create trigger calls_paused before insert on public.calls for each row execute function app.on_write_check_paused();
create trigger meetings_paused before insert on public.meetings for each row execute function app.on_write_check_paused();

create function app.on_file_check_space() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  c public.companies := app.company_of_conversation(new.conversation_id);
  gb integer := app.storage_limit(c);
begin
  if c.house then return new; end if;
  case app.company_state(c)
    when 'suspended' then raise exception 'This company’s account is paused. Contact EA Meet.';
    when 'ended' then raise exception 'The plan has ended, so new files can’t be shared. A company admin can choose a plan under Company and billing.';
    else null;
  end case;
  perform 1 from public.companies where id = c.id for update;
  if app.company_storage(c.id) + new.size > gb::bigint * 1073741824 then
    raise exception 'Your company has used its % GB of file storage. Delete some files or choose a bigger plan.', gb;
  end if;
  return new;
end $$;
create trigger files_space before insert on public.files for each row execute function app.on_file_check_space();

-- Addresses anyone can get: they say nothing about where someone works.
create function app.public_mail_domain(d text) returns boolean
language sql immutable set search_path = '' as $$
  select d ~ '^(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|me|mac|aol|gmx|web|mail|email|zoho|zohomail|yandex|protonmail|proton|pm|tutanota|tuta|fastmail|hey|orange|wanadoo|free|sfr|laposte|bbox|qq|163|126|mailinator|yopmail|guerrillamail|tempmail|10minutemail)\.[a-z.]+$';
$$;

create function app.my_domain() returns text
language sql stable security definer set search_path = '' as $$
  select split_part(email, '@', 2) from app.users where id = app.uid() and (password_set or last_sign_in_at is not null);
$$;

-- An admin of any of the company's workspaces.
create function app.is_company_admin(co uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
                 where w.company_id = co and m.user_id = app.uid() and m.role = 'admin');
$$;

-- The company of a workspace you administer, or a refusal.
create function app.my_company(ws uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare co uuid := (select company_id from public.workspaces where id = ws);
begin
  if co is null or not app.is_company_admin(co) then raise exception 'Only company admins can do that'; end if;
  return co;
end $$;

create function app.order_json(o public.orders) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', o.id, 'number', 'EAM-' || o.number, 'plan', (select name from public.plans where id = o.plan_id),
    'people', o.people, 'months', o.months, 'unit_price', o.unit_price, 'currency', o.currency, 'amount', o.amount,
    'status', o.status, 'reference', o.reference, 'created_at', o.created_at, 'paid_at', o.paid_at, 'paid_until', o.paid_until);
$$;

-- ---------------------------------------------------------------- What the public website shows

create function app.site_info() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'signup_open', s.signup_open and exists (select 1 from app.users), -- the platform owner's account comes first
    'trial_days', s.trial_days, 'trial_people', s.trial_people, 'trial_gb', s.trial_gb, 'currency', s.currency, 'contact_email', s.contact_email,
    'plans', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'summary', p.summary, 'price_month', p.price_month,
        'max_people', p.max_people, 'storage_gb', p.storage_gb) order by p.sort, p.name), '[]'::jsonb) from public.plans p where p.listed))
  from app.platform_settings s;
$$;

-- ---------------------------------------------------------------- Registering and joining

create function public.create_company(company_name text, country text, size text, plan text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := app.uid();
  s app.platform_settings;
  nm text := btrim(regexp_replace(coalesce(company_name, ''), '\s+', ' ', 'g'));
  co uuid;
  ws uuid;
  conv uuid;
begin
  if me is null then raise exception 'Not signed in'; end if;
  select * into s from app.platform_settings;
  if not s.signup_open then raise exception 'New companies can’t register at the moment. Contact EA Meet.'; end if;
  if char_length(nm) not between 2 and 60 then raise exception 'Enter your company’s name (2 to 60 characters).'; end if;
  -- The name goes into invite emails, so it can't carry a link.
  if nm ~* '://|www\.|[<>@/\\]' then raise exception 'Use your company’s name only, without a web address.'; end if;
  if not exists (select 1 from public.plans where id = plan and listed) then raise exception 'Choose a plan.'; end if;
  perform pg_advisory_xact_lock(736601, hashtext(me::text));
  if (select count(*) from public.companies where created_by = me) >= 3 then
    raise exception 'You have already registered 3 companies. Contact EA Meet to add more.';
  end if;
  insert into public.companies (name, country, size, plan_id, trial_ends_at, created_by)
  values (nm, nullif(btrim(create_company.country), ''), nullif(btrim(create_company.size), ''), plan, now() + make_interval(days => s.trial_days), me)
  returning id into co;
  insert into public.workspaces (name, company_id, created_by) values (nm, co, me) returning id into ws;
  insert into public.conversations (workspace_id, kind, name, topic, created_by)
  values (ws, 'channel', 'general', 'Announcements and chat for everyone here.', me) returning id into conv;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, me, 'admin');
  update public.conversation_members set role = 'admin' where conversation_id = conv and user_id = me;
  return ws;
end $$;

-- Companies that let people with your confirmed email domain join by themselves.
create function public.joinable_companies() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name)), '[]'::jsonb)
  from public.companies c
  where c.domain_join and c.email_domain = app.my_domain() and c.suspended_at is null and not app.in_company(c.id, app.uid())
    and not exists (select 1 from app.company_blocks b where b.company_id = c.id and b.user_id = app.uid());
$$;

create function public.join_company(co uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare ws uuid;
begin
  if not exists (select 1 from jsonb_array_elements(public.joinable_companies()) j where (j ->> 'id')::uuid = co) then
    raise exception 'You can’t join that company by yourself. Ask its admin to invite you.';
  end if;
  select id into ws from public.workspaces where company_id = co order by created_at limit 1;
  insert into public.workspace_members (workspace_id, user_id) values (ws, app.uid());
  return ws;
end $$;

-- ---------------------------------------------------------------- Company and billing (company admins)

create function public.company_overview(ws uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.companies;
  s app.platform_settings;
  d text := app.my_domain();
begin
  select * into c from public.companies where id = app.my_company(ws);
  select * into s from app.platform_settings;
  return jsonb_build_object('id', c.id, 'name', c.name, 'house', c.house, 'state', app.company_state(c), 'plan_id', c.plan_id,
    'trial_ends_at', c.trial_ends_at, 'paid_until', c.paid_until, 'people', app.company_people(c.id), 'people_limit', app.people_limit(c),
    'storage_used', app.company_storage(c.id), 'storage_gb', app.storage_limit(c),
    'domain', case when c.domain_join then c.email_domain end,
    'my_domain', case when not app.public_mail_domain(d) then d end,
    'payment_instructions', s.payment_instructions, 'contact_email', s.contact_email,
    'orders', case when c.house then '[]'::jsonb else (select coalesce(jsonb_agg(app.order_json(o) order by o.number desc), '[]'::jsonb) from public.orders o where o.company_id = c.id) end);
end $$;

-- Let everyone with your own (confirmed) email domain join, or stop that.
create function public.set_domain_join(ws uuid, allow boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  co uuid := app.my_company(ws);
  d text := app.my_domain();
begin
  if not allow then
    update public.companies set domain_join = false where id = co;
    return;
  end if;
  if d is null or app.public_mail_domain(d) then
    raise exception 'Sign in with your company email address to use this. Addresses like Gmail are open to anyone.';
  end if;
  if exists (select 1 from public.companies where domain_join and email_domain = d and id <> co) then
    raise exception 'Another company on EA Meet already uses %. Contact EA Meet if that is wrong.', d;
  end if;
  update public.companies set domain_join = true, email_domain = d where id = co;
end $$;

create function public.place_order(ws uuid, plan text, people integer, months integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  co uuid := app.my_company(ws);
  p public.plans;
  cur text := (select currency from app.platform_settings);
  o public.orders;
begin
  perform 1 from public.companies where id = co for update;
  if (select house from public.companies where id = co) then raise exception 'This company runs EA Meet, so there is nothing to pay.'; end if;
  if months is null or months not in (1, 3, 6, 12) then raise exception 'Choose 1, 3, 6 or 12 months.'; end if;
  select * into p from public.plans where id = plan and listed;
  if p.id is null then raise exception 'Choose a plan.'; end if;
  if p.price_month is null then raise exception 'The price for % isn’t set yet. Contact EA Meet for a quote.', p.name; end if;
  if people is null or people < 1 or people > 100000 then raise exception 'Enter how many people will use EA Meet.'; end if;
  if people < app.company_people(co) then
    raise exception 'You already have % people. Order at least that many.', app.company_people(co);
  end if;
  if p.max_people is not null and people > p.max_people then
    raise exception '% covers up to % people. Choose a bigger plan.', p.name, p.max_people;
  end if;
  update public.orders set status = 'cancelled' where company_id = co and status = 'open'; -- a new order replaces it
  insert into public.orders (company_id, plan_id, people, months, unit_price, currency, amount, created_by)
  values (co, p.id, people, months, p.price_month, cur, p.price_month * people * months, app.uid())
  returning * into o;
  return app.order_json(o);
end $$;

create function public.cancel_order(ws uuid, order_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.orders set status = 'cancelled' where id = order_id and company_id = app.my_company(ws) and status = 'open';
  if not found then raise exception 'That order can’t be cancelled'; end if;
end $$;

-- ---------------------------------------------------------------- The platform owner

create function app.must_be_owner() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'Only the platform owner can do that'; end if;
end $$;

create function public.platform_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.must_be_owner();
  return jsonb_build_object(
    'settings', (select to_jsonb(s) - 'only_one' from app.platform_settings s),
    'plans', (select coalesce(jsonb_agg(to_jsonb(p) order by p.sort, p.name), '[]'::jsonb) from public.plans p),
    'companies', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'country', c.country, 'size', c.size, 'house', c.house,
        'state', app.company_state(c), 'plan', (select name from public.plans where id = c.plan_id), 'people', app.company_people(c.id),
        'people_limit', app.people_limit(c), 'storage_used', app.company_storage(c.id), 'trial_ends_at', c.trial_ends_at, 'paid_until', c.paid_until,
        'created_at', c.created_at, 'contact', (select email from public.profiles where id = c.created_by),
        'orders', (select coalesce(jsonb_agg(app.order_json(o) order by o.number desc), '[]'::jsonb) from public.orders o where o.company_id = c.id and o.status <> 'cancelled'))
        order by c.house desc, c.created_at desc), '[]'::jsonb) from public.companies c));
end $$;

create function public.platform_save_plan(plan jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.must_be_owner();
  update public.plans set
    name = btrim(plan ->> 'name'), summary = btrim(coalesce(plan ->> 'summary', '')),
    price_month = nullif(plan ->> 'price_month', '')::numeric, max_people = nullif(plan ->> 'max_people', '')::integer,
    storage_gb = (plan ->> 'storage_gb')::integer, listed = coalesce((plan ->> 'listed')::boolean, true)
  where id = plan ->> 'id';
  if not found then raise exception 'No such plan'; end if;
end $$;

create function public.platform_save_settings(settings jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.must_be_owner();
  update app.platform_settings set
    signup_open = (settings ->> 'signup_open')::boolean, trial_days = (settings ->> 'trial_days')::integer,
    trial_people = (settings ->> 'trial_people')::integer, trial_gb = (settings ->> 'trial_gb')::integer,
    currency = upper(btrim(settings ->> 'currency')), payment_instructions = btrim(settings ->> 'payment_instructions'),
    contact_email = lower(btrim(settings ->> 'contact_email'));
end $$;

create function public.platform_company_action(co uuid, action text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.must_be_owner();
  if exists (select 1 from public.companies where id = co and house) then raise exception 'This company runs EA Meet and can’t be changed here'; end if;
  if action = 'pause' then update public.companies set suspended_at = now() where id = co;
  elsif action = 'resume' then update public.companies set suspended_at = null where id = co;
  elsif action = 'extend_trial' then update public.companies set trial_ends_at = greatest(coalesce(trial_ends_at, now()), now()) + interval '14 days' where id = co;
  else raise exception 'Unknown action'; end if;
end $$;

-- The money arrived: the plan starts, or continues from where the last payment ends.
create function public.platform_mark_paid(order_id uuid, reference text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  till timestamptz;
begin
  perform app.must_be_owner();
  select * into o from public.orders where id = order_id for update;
  if o.id is null or o.status <> 'open' then raise exception 'That order is not waiting for payment'; end if;
  update public.companies set plan_id = o.plan_id, seats = o.people,
    paid_until = greatest(coalesce(paid_until, now()), now()) + make_interval(months => o.months)
  where id = o.company_id returning paid_until into till;
  update public.orders set status = 'paid', paid_at = now(), reference = nullif(btrim(platform_mark_paid.reference), ''), paid_until = till
  where id = o.id returning * into o;
  return app.order_json(o);
end $$;

-- ---------------------------------------------------------------- Existing functions, now company-aware

-- The platform owner adds workspaces to the house company; a client company's admins add
-- them to their own (say which by naming a workspace they administer).
drop function public.create_workspace(text);
create function public.create_workspace(ws_name text, beside uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := app.uid();
  co uuid := app.house_company();
  ws uuid;
begin
  if beside is not null then co := app.my_company(beside); end if;
  if co = app.house_company() then
    if not public.is_owner() then raise exception 'Only the owner can create workspaces'; end if;
  elsif (select count(*) from public.workspaces where company_id = co) >= 20 then
    raise exception 'A company can have up to 20 workspaces';
  end if;
  insert into public.workspaces (name, company_id, created_by) values (btrim(ws_name), co, me) returning id into ws;
  insert into public.conversations (workspace_id, kind, name, topic, created_by)
  values (ws, 'channel', 'general', 'Announcements and chat for everyone here.', me);
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, me, 'admin');
  update public.conversation_members set role = 'admin'
  where user_id = me and conversation_id = (select id from public.conversations where workspace_id = ws and name = 'general' and kind = 'channel');
  return ws;
end $$;

-- Adds someone straight away only if they are already with this company. Anyone else is
-- asked first, by email (returns false). As before, the house company may also add an
-- account that isn't in any workspace.
create or replace function public.add_workspace_member(ws uuid, member_email text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid;
  co uuid := (select company_id from public.workspaces where id = ws);
begin
  if not public.is_ws_admin(ws) then raise exception 'Only workspace admins can add people'; end if;
  select id into uid from public.profiles where lower(email) = lower(btrim(member_email));
  if uid is null then return false; end if;
  if exists (select 1 from public.workspace_members where workspace_id = ws and user_id = uid) then
    raise exception 'That person is already in this workspace';
  end if;
  if not app.in_company(co, uid) and (co <> app.house_company() or exists (select 1 from public.workspace_members where user_id = uid)) then return false; end if;
  insert into public.workspace_members (workspace_id, user_id) values (ws, uid);
  return true;
end $$;

create or replace function public.remove_workspace_member(ws uuid, member uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare co uuid := (select company_id from public.workspaces where id = ws);
begin
  if not public.is_ws_admin(ws) then raise exception 'Only workspace admins can remove people'; end if;
  if member = app.uid() then raise exception 'You can’t remove yourself'; end if;
  if exists (select 1 from public.workspace_members where workspace_id = ws and user_id = member and role = 'admin')
     and (select count(*) from public.workspace_members where workspace_id = ws and role = 'admin') <= 1 then
    raise exception 'The workspace needs at least one admin';
  end if;
  delete from public.conversation_members m using public.conversations c
  where m.conversation_id = c.id and c.workspace_id = ws and m.user_id = member;
  delete from public.workspace_members where workspace_id = ws and user_id = member;
  if found and not app.in_company(co, member) then
    insert into app.company_blocks (company_id, user_id) values (co, member) on conflict do nothing;
  end if;
end $$;

-- "What's new" posts are written by the platform owner, who must not end up inside a client
-- company's channels: they now go to the house company's workspaces only.
create or replace function public.post_app_update(body text, ref text default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  author uuid;
  ws uuid;
  conv uuid;
  posted integer := 0;
begin
  if body is null or btrim(body) = '' then raise exception 'Nothing to post'; end if;
  if ref is not null then
    insert into public.app_updates (ref) values (ref) on conflict do nothing;
    if not found then return 0; end if; -- already posted
  end if;
  select id into author from public.profiles where role = 'admin' order by created_at limit 1;
  if author is null then raise exception 'No owner account to post as'; end if;

  for ws in select id from public.workspaces where company_id = app.house_company() loop
    select id into conv from public.conversations
      where workspace_id = ws and kind = 'channel' and name = 'ea-meet-updates';
    if conv is null then
      insert into public.conversations (workspace_id, kind, name, topic, posting, created_by)
      values (ws, 'channel', 'ea-meet-updates', 'What''s new in EA Meet: every update, as it goes live.', 'admins', author)
      returning id into conv;
      insert into public.conversation_members (conversation_id, user_id, role)
      select conv, m.user_id, case when m.user_id = author or m.role = 'admin' then 'admin' else 'member' end
      from public.workspace_members m where m.workspace_id = ws
      on conflict do nothing;
      insert into public.conversation_members (conversation_id, user_id, role)
      values (conv, author, 'admin') on conflict (conversation_id, user_id) do update set role = 'admin';
    end if;
    insert into public.messages (conversation_id, author_id, body) values (conv, author, left(body, 4000));
    posted := posted + 1;
  end loop;
  return posted;
end $$;

-- Your workspaces, each with its company's state (for the "trial ends" notice).
create or replace function public.list_workspaces() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('role', m.role,
    'workspaces', jsonb_build_object('id', w.id, 'name', w.name, 'logo_url', w.logo_url),
    'company', jsonb_build_object('house', c.house, 'state', app.company_state(c), 'trial_ends_at', c.trial_ends_at,
      'storage_gb', app.storage_limit(c)))), '[]'::jsonb)
  from public.workspace_members m join public.workspaces w on w.id = m.workspace_id join public.companies c on c.id = w.company_id
  where m.user_id = app.uid();
$$;

-- ---------------------------------------------------------------- Access

revoke execute on all functions in schema app from public;
grant execute on function app.uid() to public;
revoke execute on function
  public.create_company(text, text, text, text), public.joinable_companies(), public.join_company(uuid),
  public.company_overview(uuid), public.set_domain_join(uuid, boolean), public.place_order(uuid, text, integer, integer), public.cancel_order(uuid, uuid),
  public.platform_overview(), public.platform_save_plan(jsonb), public.platform_save_settings(jsonb),
  public.platform_company_action(uuid, text), public.platform_mark_paid(uuid, text), public.create_workspace(text, uuid)
from public;
grant execute on function
  public.create_company(text, text, text, text), public.joinable_companies(), public.join_company(uuid),
  public.company_overview(uuid), public.set_domain_join(uuid, boolean), public.place_order(uuid, text, integer, integer), public.cancel_order(uuid, uuid),
  public.platform_overview(), public.platform_save_plan(jsonb), public.platform_save_settings(jsonb),
  public.platform_company_action(uuid, text), public.platform_mark_paid(uuid, text), public.create_workspace(text, uuid)
to ea_user;
