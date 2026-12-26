-- Server sizes: each plan is now a place on the shared server, sized by the number of people,
-- with one price a month for the whole company (it was a price per person). A client says how
-- many people they are and gets the size that fits; paying opens all the places of that size.

alter table public.plans add column server text not null default 'shared' check (server in ('shared', 'own'));
comment on column public.plans.price_month is 'per company, per month; null = not set yet ("ask us")';

-- The starting sizes, only where the platform owner hasn't set prices yet.
do $$
begin
  if exists (select 1 from public.plans where price_month is not null) then return; end if;
  update public.plans set summary = 'For a small team getting organised.', max_people = 10, storage_gb = 2, sort = 1 where id = 'starter';
  update public.plans set summary = 'For a company with several teams.', max_people = 50, storage_gb = 10, sort = 3 where id = 'business';
  update public.plans set summary = 'More than 100 people, on a server of your own. We agree the details with you.', max_people = null, storage_gb = 50, sort = 5, server = 'own' where id = 'enterprise';
  insert into public.plans (id, name, summary, max_people, storage_gb, sort) values
    ('team', 'Team', 'For a growing team.', 25, 5, 2),
    ('business-plus', 'Business Plus', 'For a larger company with many teams.', 100, 25, 4)
  on conflict (id) do nothing;
end $$;

-- How much this server can take, so the console can say when it is filling up.
alter table app.platform_settings
  add column server_people integer not null default 50 check (server_people between 1 and 1000000),
  add column server_gb     integer not null default 30 check (server_gb between 1 and 1000000);

-- Places and storage given out: what each active or trying client may use, and what the house uses.
create function app.server_room() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('people', s.server_people, 'gb', s.server_gb,
    'people_given', (select coalesce(sum(case when c.house or app.people_limit(c) is null then app.company_people(c.id) else app.people_limit(c) end), 0)
                     from public.companies c where app.company_state(c) in ('active', 'trial')),
    'gb_given', (select coalesce(ceil(sum(case when c.house or app.storage_limit(c) is null then app.company_storage(c.id) / 1073741824.0 else app.storage_limit(c) end)), 0)
                 from public.companies c where app.company_state(c) in ('active', 'trial')))
  from app.platform_settings s;
$$;

create or replace function app.site_info() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'signup_open', s.signup_open and exists (select 1 from app.users), -- the platform owner's account comes first
    'trial_days', s.trial_days, 'trial_people', s.trial_people, 'trial_gb', s.trial_gb, 'currency', s.currency, 'contact_email', s.contact_email,
    'plans', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'summary', p.summary, 'price_month', p.price_month,
        'max_people', p.max_people, 'storage_gb', p.storage_gb, 'server', p.server) order by p.sort, p.name), '[]'::jsonb) from public.plans p where p.listed))
  from app.platform_settings s;
$$;

-- "people" only matters for a size without a limit; every other size opens all its places.
create or replace function public.place_order(ws uuid, plan text, people integer, months integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  co uuid := app.my_company(ws);
  p public.plans;
  places integer;
  o public.orders;
begin
  perform 1 from public.companies where id = co for update;
  if (select house from public.companies where id = co) then raise exception 'This company runs EA Meet, so there is nothing to pay.'; end if;
  if months is null or months not in (1, 3, 6, 12) then raise exception 'Choose 1, 3, 6 or 12 months.'; end if;
  select * into p from public.plans where id = plan and listed;
  if p.id is null then raise exception 'Choose a server size.'; end if;
  if p.price_month is null then raise exception 'The price for % isn’t set yet. Contact EA Meet for a quote.', p.name; end if;
  places := coalesce(p.max_people, people);
  if places is null or places < 1 or places > 100000 then raise exception 'Enter how many people will use EA Meet.'; end if;
  if places < app.company_people(co) then
    raise exception 'You already have % people, and % is for up to %. Choose a bigger size.', app.company_people(co), p.name, places;
  end if;
  update public.orders set status = 'cancelled' where company_id = co and status = 'open'; -- a new order replaces it
  insert into public.orders (company_id, plan_id, people, months, unit_price, currency, amount, created_by)
  values (co, p.id, places, months, p.price_month, (select currency from app.platform_settings), p.price_month * months, app.uid())
  returning * into o;
  return app.order_json(o);
end $$;

create or replace function public.platform_record_payment(co uuid, plan text, people integer, months integer, amount numeric, reference text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p public.plans;
  c public.companies;
  o public.orders;
  places integer;
begin
  perform app.must_be_owner();
  select * into c from public.companies where id = co for update;
  if c.id is null or c.house then raise exception 'Choose a client company.'; end if;
  select * into p from public.plans where id = plan;
  if p.id is null then raise exception 'Choose a server size.'; end if;
  if months is null or months not in (1, 3, 6, 12) then raise exception 'Choose 1, 3, 6 or 12 months.'; end if;
  places := coalesce(p.max_people, people);
  if places is null or places not between 1 and 100000 then raise exception 'Enter how many people they paid for.'; end if;
  if places < app.company_people(co) then raise exception '% already has % people, and % is for up to %. Choose a bigger size.', c.name, app.company_people(co), p.name, places; end if;
  if amount is null or amount < 0 or amount > 999999999 then raise exception 'Enter the amount received.'; end if;
  update public.orders set status = 'cancelled' where company_id = co and status = 'open'; -- this payment replaces it
  insert into public.orders (company_id, plan_id, people, months, unit_price, currency, amount, created_by)
  values (co, p.id, places, months, round(amount / months, 2), (select currency from app.platform_settings), amount, app.company_contact(co))
  returning * into o;
  return public.platform_mark_paid(o.id, reference);
end $$;

-- The server's room is optional here: installed apps from before this change don't send it.
create or replace function public.platform_save_settings(settings jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.must_be_owner();
  update app.platform_settings set
    signup_open = (settings ->> 'signup_open')::boolean, trial_days = (settings ->> 'trial_days')::integer,
    trial_people = (settings ->> 'trial_people')::integer, trial_gb = (settings ->> 'trial_gb')::integer,
    currency = upper(btrim(settings ->> 'currency')), payment_instructions = btrim(settings ->> 'payment_instructions'),
    contact_email = lower(btrim(settings ->> 'contact_email')),
    server_people = coalesce((settings ->> 'server_people')::integer, server_people), server_gb = coalesce((settings ->> 'server_gb')::integer, server_gb);
end $$;

revoke execute on all functions in schema app from public;
grant execute on function app.uid() to public;
