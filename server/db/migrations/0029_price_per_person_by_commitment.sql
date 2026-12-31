-- One price per person a month, for at least so many people, lower for a longer commitment:
-- 1, 3, 6 or 12 months paid at once. Orders and payments from before stay as they are.
alter table public.plans rename column base_people to min_people;
alter table public.plans add column prices jsonb;
update public.plans set prices = jsonb_build_object('1', m, '3', m, '6', m, '12', least(round(y / 12, 2), m))
from (select id as plan, case when min_people is null then price_month else extra_month end as m,
        case when min_people is null then price_year else extra_year end as y from public.plans) x
where plan = id and m is not null;
comment on column public.plans.min_people is 'the price is per person, and at least this many are paid for; null = one price for the whole company (the fixed sizes from before)';
comment on column public.plans.prices is 'the price of one month when 1, 3, 6 or 12 months are paid at once: {"1": …, "3": …, "6": …, "12": …}; null = not set yet ("ask us")';
drop function app.plan_price(public.plans, integer, boolean);
drop function app.year_price(public.plans);

-- What so many people cost for so many months paid at once. Null = no price set yet.
create function app.plan_price(p public.plans, people integer, months integer) returns numeric
language sql immutable set search_path = '' as $$
  select (p.prices ->> months::text)::numeric * months * case when p.min_people is null then 1 else greatest(people, p.min_people) end;
$$;

create or replace function public.place_order(ws uuid, plan text, people integer, months integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  co uuid := app.my_company(ws);
  p public.plans;
  places integer;
  due numeric;
  o public.orders;
  s app.platform_settings;
begin
  perform 1 from public.companies where id = co for update;
  select * into s from app.platform_settings;
  if (select house from public.companies where id = co) then raise exception 'This company runs EA Meet, so there is nothing to pay.'; end if;
  if months is null or months not in (1, 3, 6, 12) then raise exception 'Choose 1, 3, 6 or 12 months.'; end if;
  select * into p from public.plans where id = plan and listed;
  if p.id is null then raise exception 'Choose a plan.'; end if;
  if people is null or people < 1 or people > 100000 then raise exception 'Enter how many people will use EA Meet.'; end if;
  -- A fixed size opens all its places; a price per person opens the places that are paid for.
  places := case when p.min_people is null then coalesce(p.max_people, people) else greatest(people, p.min_people) end;
  if places < app.company_people(co) then
    raise exception 'You already have % people. Order at least that many.', app.company_people(co);
  end if;
  if places > p.max_people then raise exception '% covers up to % people. Choose a bigger plan.', p.name, p.max_people; end if;
  due := app.plan_price(p, places, months);
  if due is null then raise exception 'The price for % isn’t set yet. Contact EA Meet for a quote.', p.name; end if;
  -- A payment that is being checked belongs to its order: a new one must not push it aside.
  if exists (select 1 from public.orders where company_id = co and status = 'open' and client_reference is not null) then
    raise exception 'We are checking your last payment. You can order again when that is done.';
  end if;
  update public.orders set status = 'cancelled' where company_id = co and status = 'open'; -- a new order replaces it
  insert into public.orders (company_id, plan_id, people, months, unit_price, currency, amount, vat_rate, vat, seller, buyer, created_by)
  values (co, p.id, places, months, round(due / months, 2), s.currency, due, s.vat_rate, app.vat_on(due, s.vat_rate, s.currency),
    case when app.invoicing(s) then s.seller end, (select app.buyer(c) from public.companies c where c.id = co), app.uid())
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
  s app.platform_settings;
  net numeric;
begin
  perform app.must_be_owner();
  select * into s from app.platform_settings;
  select * into c from public.companies where id = co for update;
  if c.id is null or c.house then raise exception 'Choose a client company.'; end if;
  select * into p from public.plans where id = plan;
  if p.id is null then raise exception 'Choose a plan.'; end if;
  if months is null or months not in (1, 3, 6, 12) then raise exception 'Choose 1, 3, 6 or 12 months.'; end if;
  places := case when p.min_people is null then coalesce(p.max_people, people) else greatest(people, p.min_people) end;
  if places is null or places not between 1 and 100000 then raise exception 'Enter how many people they paid for.'; end if;
  if places < app.company_people(co) then raise exception '% already has % people. Enter at least that many.', c.name, app.company_people(co); end if;
  if places > p.max_people then raise exception '% covers up to % people. Choose a bigger plan.', p.name, p.max_people; end if;
  if amount is null or amount < 0 or amount > 999999999 then raise exception 'Enter the amount received.'; end if;
  update public.orders set status = 'cancelled' where company_id = co and status = 'open'; -- this payment replaces it
  -- What arrived has the VAT in it.
  net := round(amount / (1 + s.vat_rate / 100), case when s.currency = 'XAF' then 0 else 2 end);
  insert into public.orders (company_id, plan_id, people, months, unit_price, currency, amount, vat_rate, vat, seller, buyer, created_by)
  values (co, p.id, places, months, round(net / months, 2), s.currency, net, s.vat_rate, amount - net,
    case when app.invoicing(s) then s.seller end, app.buyer(c), app.company_contact(co))
  returning * into o;
  return public.platform_mark_paid(o.id, reference);
end $$;

-- As before, but the time that is left is compared by the price of a month.
create or replace function public.platform_mark_paid(order_id uuid, reference text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  c public.companies;
  was numeric;
  is_now numeric;
  rest interval;
  till timestamptz;
  yr integer;
  n integer;
begin
  perform app.must_be_owner();
  select * into o from public.orders where id = order_id for update;
  if o.id is null or o.status <> 'open' then raise exception 'That order is not waiting for payment'; end if;
  select * into c from public.companies where id = o.company_id for update;
  rest := greatest(coalesce(c.paid_until, now()) - now(), interval '0');
  select app.plan_price(p, c.seats, 1) into was from public.plans p where p.id = c.plan_id;
  select app.plan_price(p, o.people, 1) into is_now from public.plans p where p.id = o.plan_id;
  if rest > interval '0' and was > 0 and is_now > 0 then rest := rest * (was / is_now)::double precision; end if;
  update public.companies set plan_id = o.plan_id, seats = o.people,
    paid_until = now() + rest + make_interval(months => o.months),
    suspended_at = case when pause_reason = 'unpaid' then null else suspended_at end,
    pause_reason = case when pause_reason = 'unpaid' then null else pause_reason end
  where id = o.company_id returning paid_until into till;
  -- The final invoice: the next number of this year, without gaps. The counter's row stays locked
  -- until this payment is saved, so two payments at once can't get the same number.
  if o.seller is not null then
    yr := extract(year from now() at time zone 'Africa/Douala');
    insert into app.invoice_counter (year, last) values (yr, 1) on conflict (year) do update set last = app.invoice_counter.last + 1 returning last into n;
  end if;
  update public.orders set status = 'paid', paid_at = now(), paid_until = till,
    reference = coalesce(nullif(btrim(platform_mark_paid.reference), ''), client_reference),
    invoice_number = case when n is not null then 'EA-' || yr || '-' || lpad(n::text, greatest(4, length(n::text)), '0') end
  where id = o.id returning * into o;
  return app.order_json(o);
end $$;

-- Installed apps from before this change don't know these prices: what is saved then stays.
create or replace function public.platform_save_plan(plan jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m1 numeric := nullif(plan -> 'prices' ->> '1', '')::numeric;
  m3 numeric := coalesce(nullif(plan -> 'prices' ->> '3', '')::numeric, m1); -- left empty: the same as for the shorter time
  m6 numeric := coalesce(nullif(plan -> 'prices' ->> '6', '')::numeric, m3);
  m12 numeric := coalesce(nullif(plan -> 'prices' ->> '12', '')::numeric, m6);
begin
  perform app.must_be_owner();
  if m1 is null and m12 is not null then raise exception 'Enter the price for 1 month too.'; end if;
  if least(m1, m3, m6, m12) < 0 or m1 > 9999999 then raise exception 'Enter the price as a number, or leave it empty.'; end if;
  if m3 > m1 or m6 > m3 or m12 > m6 then raise exception 'A longer commitment can’t cost more a month than a shorter one.'; end if;
  update public.plans set
    name = btrim(plan ->> 'name'), summary = btrim(coalesce(plan ->> 'summary', '')),
    prices = case when not plan ? 'prices' then prices when m1 is null then null else jsonb_build_object('1', m1, '3', m3, '6', m6, '12', m12) end,
    min_people = case when plan ? 'min_people' then nullif(plan ->> 'min_people', '')::integer else min_people end,
    max_people = nullif(plan ->> 'max_people', '')::integer,
    storage_gb = (plan ->> 'storage_gb')::integer, listed = coalesce((plan ->> 'listed')::boolean, true)
  where id = plan ->> 'id';
  if not found then raise exception 'No such plan'; end if;
end $$;

-- price_month stays empty for installed apps from before this change: they then show no price at all, instead of a wrong one.
create or replace function app.site_info() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'signup_open', s.signup_open and exists (select 1 from app.users), -- the platform owner's account comes first
    'trial_days', s.trial_days, 'trial_people', s.trial_people, 'trial_gb', s.trial_gb, 'currency', s.currency, 'contact_email', s.contact_email,
    'unlimited_files', s.files_elsewhere, 'vat_rate', s.vat_rate,
    'plans', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'summary', p.summary, 'price_month', null,
        'prices', p.prices, 'min_people', p.min_people,
        'max_people', p.max_people, 'storage_gb', p.storage_gb, 'server', p.server) order by p.sort, p.name), '[]'::jsonb) from public.plans p where p.listed))
  from app.platform_settings s;
$$;

alter table public.plans drop column price_month, drop column price_year, drop column extra_month, drop column extra_year;
revoke execute on function app.plan_price(public.plans, integer, integer) from public;
