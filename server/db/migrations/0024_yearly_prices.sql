-- Paying for a year at once can cost less than twelve months. price_year is what the whole
-- company pays for the year; null = twelve times the monthly price.
alter table public.plans add column price_year numeric(12, 2) check (price_year >= 0);
comment on column public.plans.price_year is 'per company, for a year paid at once; null = twelve times price_month';

-- What a year costs. Never more than twelve months, also when only the monthly price was lowered.
create function app.year_price(p public.plans) returns numeric
language sql immutable set search_path = '' as $$ select least(p.price_year, p.price_month * 12) $$;

create or replace function app.site_info() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'signup_open', s.signup_open and exists (select 1 from app.users), -- the platform owner's account comes first
    'trial_days', s.trial_days, 'trial_people', s.trial_people, 'trial_gb', s.trial_gb, 'currency', s.currency, 'contact_email', s.contact_email,
    'plans', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'summary', p.summary, 'price_month', p.price_month, 'price_year', app.year_price(p),
        'max_people', p.max_people, 'storage_gb', p.storage_gb, 'server', p.server) order by p.sort, p.name), '[]'::jsonb) from public.plans p where p.listed))
  from app.platform_settings s;
$$;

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
  values (co, p.id, places, months, case when months = 12 then round(app.year_price(p) / 12, 2) else p.price_month end,
    (select currency from app.platform_settings), case when months = 12 then app.year_price(p) else p.price_month * months end, app.uid())
  returning * into o;
  return app.order_json(o);
end $$;

-- Installed apps from before this change don't send price_year: what is saved then stays.
create or replace function public.platform_save_plan(plan jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.must_be_owner();
  if nullif(plan ->> 'price_year', '')::numeric > nullif(plan ->> 'price_month', '')::numeric * 12 then
    raise exception 'A year can’t cost more than twelve months.';
  end if;
  update public.plans set
    name = btrim(plan ->> 'name'), summary = btrim(coalesce(plan ->> 'summary', '')),
    price_month = nullif(plan ->> 'price_month', '')::numeric, max_people = nullif(plan ->> 'max_people', '')::integer,
    price_year = case when plan ? 'price_year' then nullif(plan ->> 'price_year', '')::numeric else price_year end,
    storage_gb = (plan ->> 'storage_gb')::integer, listed = coalesce((plan ->> 'listed')::boolean, true)
  where id = plan ->> 'id';
  if not found then raise exception 'No such plan'; end if;
end $$;

revoke execute on function app.year_price(public.plans) from public;
