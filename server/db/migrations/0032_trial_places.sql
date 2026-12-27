-- The owner can give one client more or fewer places in its free trial than the usual number,
-- and the console tells places promised to clients apart from people who are really there.
alter table public.companies add column trial_people integer check (trial_people between 1 and 100000); -- null: the usual number

create or replace function app.people_limit(c public.companies) returns integer
language sql stable security definer set search_path = '' as $$
  select case when c.house then null
    when c.paid_until > now() then c.seats
    else (select least(p.max_people, coalesce(c.trial_people, s.trial_people)) from public.plans p, app.platform_settings s where p.id = c.plan_id) end;
$$;

create or replace function app.server_room() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('people', s.server_people, 'gb', s.server_gb,
    'people_given', (select coalesce(sum(case when c.house or app.people_limit(c) is null then app.company_people(c.id) else app.people_limit(c) end), 0)
                     from public.companies c where app.company_state(c) in ('active', 'trial')),
    'people_used', (select coalesce(sum(app.company_people(c.id)), 0) from public.companies c where app.company_state(c) in ('active', 'trial')),
    'gb_given', (select coalesce(ceil(sum(case when c.house or app.storage_limit(c) is null then app.company_storage(c.id) / 1073741824.0 else app.storage_limit(c) end)), 0)
                 from public.companies c where app.company_state(c) in ('active', 'trial')))
  from app.platform_settings s;
$$;
