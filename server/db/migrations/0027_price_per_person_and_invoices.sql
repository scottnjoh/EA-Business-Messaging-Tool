-- One price that grows with the company: a price for the first few people, then so much for each
-- extra person. It replaces the fixed sizes, where one more person could double the bill.
--
-- And self-service invoices. An order is a pro forma invoice from the platform owner's company.
-- The client pays (mobile money or bank), enters the reference of the payment, and the owner is
-- told. The plan starts, and the final invoice gets its number, only when the owner has seen the
-- money: a reference is something anybody can type.

-- ---------------------------------------------------------------- Invoices: who sells, who buys, VAT

alter table app.platform_settings
  -- The seller as printed on invoices: name, address, rccm, niu, phone, email, mtn, mtn_name, orange, orange_name, bank.
  add column seller   jsonb not null default '{}' check (jsonb_typeof(seller) = 'object' and length(seller::text) <= 4000),
  add column vat_rate numeric(5, 2) not null default 0 check (vat_rate between 0 and 50);
-- The client as printed on its invoices: name, address, niu, rccm.
alter table public.companies add column billing jsonb not null default '{}' check (jsonb_typeof(billing) = 'object' and length(billing::text) <= 2000);
-- "amount" is without VAT. Seller and buyer are copied: an old invoice never changes with the settings.
alter table public.orders
  add column vat_rate numeric(5, 2) not null default 0,
  add column vat      numeric(14, 2) not null default 0,
  add column seller   jsonb,
  add column buyer    jsonb,
  add column client_reference text check (char_length(client_reference) <= 60), -- what the client says they paid with
  add column client_paid_from text check (char_length(client_paid_from) <= 60),
  add column client_said_at   timestamptz,
  add column invoice_number   text unique;
create table app.invoice_counter (year integer primary key, last integer not null);

create function app.vat_on(amount numeric, rate numeric, currency text) returns numeric
language sql immutable set search_path = '' as $$ select round(amount * rate / 100, case when currency = 'XAF' then 0 else 2 end) $$;

-- Enough is known to put on an invoice: who sells, their taxpayer number, and a way to pay.
create function app.invoicing(s app.platform_settings) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(s.seller ->> 'name', '') <> '' and coalesce(s.seller ->> 'niu', '') <> ''
    and concat(s.seller ->> 'mtn', s.seller ->> 'orange', s.seller ->> 'bank') <> '';
$$;

create function app.buyer(c public.companies) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('name', c.name, 'country', c.country) || c.billing;
$$;

-- Keeps only the lines that belong on an invoice, tidied up.
create function app.clean_lines(given jsonb, allowed text[]) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from (
    select k, left(btrim(given ->> k), 300) as v from unnest(allowed) k where jsonb_typeof(given -> k) = 'string') x where v <> '';
$$;

create or replace function app.order_json(o public.orders) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', o.id, 'number', 'EAM-' || o.number, 'plan', (select name from public.plans where id = o.plan_id),
    'people', o.people, 'months', o.months, 'unit_price', o.unit_price, 'currency', o.currency, 'amount', o.amount,
    'vat_rate', o.vat_rate, 'vat', o.vat, 'total', o.amount + o.vat, 'seller', o.seller, 'buyer', o.buyer, 'invoice_number', o.invoice_number,
    'client_reference', o.client_reference, 'client_paid_from', o.client_paid_from, 'client_said_at', o.client_said_at,
    'status', o.status, 'reference', o.reference, 'created_at', o.created_at, 'paid_at', o.paid_at, 'paid_until', o.paid_until);
$$;

-- What the client wants on its invoices. Changes the pro forma that is open, never a final invoice.
create function public.set_billing_details(ws uuid, details jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare co uuid := app.my_company(ws);
begin
  update public.companies set billing = app.clean_lines(details, array['name', 'address', 'niu', 'rccm']) where id = co;
  update public.orders set buyer = (select app.buyer(c) from public.companies c where c.id = co) where company_id = co and status = 'open';
end $$;

-- "I have paid": the reference from the mobile money message, or of the bank transfer.
create function public.report_payment(ws uuid, order_id uuid, reference text, paid_from text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  co uuid := app.my_company(ws);
  o public.orders;
  ref text := upper(regexp_replace(coalesce(reference, ''), '\s+', '', 'g'));
begin
  select * into o from public.orders where id = order_id and company_id = co for update;
  if o.id is null or o.status <> 'open' then raise exception 'That order is not waiting for payment'; end if;
  if ref !~ '^[A-Z0-9][A-Z0-9./_-]{3,59}$' then raise exception 'Enter the reference exactly as it is in the message about your payment.'; end if;
  if exists (select 1 from public.orders x where x.id <> o.id and x.status <> 'cancelled'
             and (x.client_reference = ref or upper(regexp_replace(x.reference, '\s+', '', 'g')) = ref)) then
    raise exception 'This reference was already used for another order. Check it, or contact us.';
  end if;
  update public.orders set client_reference = ref, client_paid_from = nullif(left(btrim(paid_from), 60), ''), client_said_at = now()
  where id = o.id returning * into o;
  return app.order_json(o);
end $$;

-- The owner looked, and the money isn't there: the client can correct the reference.
create function public.platform_payment_not_found(order_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  perform app.must_be_owner();
  update public.orders set client_reference = null, client_paid_from = null, client_said_at = null
  where id = order_id and status = 'open' and client_reference is not null returning * into o;
  if o.id is null then raise exception 'That order is not waiting for payment'; end if;
  return app.order_json(o);
end $$;

create or replace function public.cancel_order(ws uuid, order_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.orders where id = order_id and company_id = app.my_company(ws) and status = 'open' and client_reference is not null) then
    raise exception 'We are checking your payment for this order, so it can’t be cancelled now.';
  end if;
  update public.orders set status = 'cancelled' where id = order_id and company_id = app.my_company(ws) and status = 'open';
  if not found then raise exception 'That order can’t be cancelled'; end if;
end $$;

create function public.platform_save_seller(seller jsonb, vat_rate numeric) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.must_be_owner();
  if vat_rate is null or vat_rate not between 0 and 50 then raise exception 'Enter the VAT rate in percent, or 0.'; end if;
  update app.platform_settings set vat_rate = platform_save_seller.vat_rate,
    seller = app.clean_lines(platform_save_seller.seller, array['name', 'address', 'rccm', 'niu', 'phone', 'email', 'mtn', 'mtn_name', 'orange', 'orange_name', 'bank']);
end $$;

create or replace function public.company_overview(ws uuid) returns jsonb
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
    'payment_instructions', s.payment_instructions, 'contact_email', s.contact_email, 'billing', c.billing, 'vat_rate', s.vat_rate, 'invoicing', app.invoicing(s),
    'orders', case when c.house then '[]'::jsonb else (select coalesce(jsonb_agg(app.order_json(o) order by o.number desc), '[]'::jsonb) from public.orders o where o.company_id = c.id) end);
end $$;

-- Nobody is paused while a payment they told us about is being checked.
create or replace function app.pause_unpaid() returns table (company_id uuid, name text, email text)
language sql volatile security definer set search_path = '' as $$
  with due as (
    update public.companies c set suspended_at = now(), pause_reason = 'unpaid'
    from app.platform_settings s
    where s.auto_pause and not c.house and app.company_state(c) = 'ended'
      and greatest(app.ends_at(c) + make_interval(days => s.grace_days), c.grace_until) < now()
      and not exists (select 1 from public.orders o where o.company_id = c.id and o.status = 'open' and o.client_reference is not null)
    returning c.id, c.name
  )
  select due.id, due.name, p.email from due left join public.profiles p on p.id = app.company_contact(due.id);
$$;

-- ---------------------------------------------------------------- The price

alter table public.plans
  add column base_people integer check (base_people > 0),
  add column extra_month numeric(12, 2) check (extra_month >= 0),
  add column extra_year  numeric(12, 2) check (extra_year >= 0);
comment on column public.plans.base_people is 'price_month covers this many people; null = price_month is for the whole company, whatever its size';
comment on column public.plans.extra_month is 'per month, for each person above base_people';
comment on column public.plans.extra_year  is 'per year paid at once, for each person above base_people; null = twelve times extra_month';

insert into public.plans (id, name, summary, base_people, max_people, storage_gb, sort)
values ('company', 'Company', 'For companies of up to 100 people. The price follows the number of people.', 4, 100, 25, -1)
on conflict (id) do nothing;
-- The fixed sizes can't be ordered any more. A client that paid for one keeps it until it ends.
update public.plans set listed = false where server = 'shared' and base_people is null;
update public.companies set plan_id = 'company'
where not house and coalesce(paid_until, '-infinity') < now() and plan_id in (select id from public.plans where not listed);
update public.orders set status = 'cancelled' where status = 'open' and plan_id in (select id from public.plans where not listed);

-- What so many people cost for a month, or for a year paid at once. Null = no price set yet.
create function app.plan_price(p public.plans, people integer, yearly boolean) returns numeric
language sql immutable set search_path = '' as $$
  select case when yearly then least(p.price_year + case when x.extra > 0 then x.extra * coalesce(p.extra_year, p.extra_month * 12) else 0 end, x.month * 12) else x.month end
  from (select e.extra, p.price_month + case when e.extra > 0 then e.extra * p.extra_month else 0 end as month
        from (select greatest(people - coalesce(p.base_people, people), 0) as extra) e) x;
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
  places := case when p.base_people is null then coalesce(p.max_people, people) else greatest(people, p.base_people) end;
  if places < app.company_people(co) then
    raise exception 'You already have % people. Order at least that many.', app.company_people(co);
  end if;
  if places > p.max_people then raise exception '% covers up to % people. Choose a bigger plan.', p.name, p.max_people; end if;
  due := case when months = 12 then app.plan_price(p, places, true) else app.plan_price(p, places, false) * months end;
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
  places := case when p.base_people is null then coalesce(p.max_people, people) else greatest(people, p.base_people) end;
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

-- The money arrived: the plan starts, or continues from where the last payment ends. When the
-- number of people changes, the time that is left is counted again at the new price: ten days at
-- 9,000 a month are six days at 15,000. So nobody loses what they paid, and a year paid for 4
-- people doesn't become a year for 40 with one month's payment.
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
  select app.plan_price(p, c.seats, false) into was from public.plans p where p.id = c.plan_id;
  select app.plan_price(p, o.people, false) into is_now from public.plans p where p.id = o.plan_id;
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

-- Installed apps from before this change don't send the newer prices: what is saved then stays.
create or replace function public.platform_save_plan(plan jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.must_be_owner();
  if nullif(plan ->> 'price_year', '')::numeric > nullif(plan ->> 'price_month', '')::numeric * 12
     or nullif(plan ->> 'extra_year', '')::numeric > nullif(plan ->> 'extra_month', '')::numeric * 12 then
    raise exception 'A year can’t cost more than twelve months.';
  end if;
  update public.plans set
    name = btrim(plan ->> 'name'), summary = btrim(coalesce(plan ->> 'summary', '')),
    price_month = nullif(plan ->> 'price_month', '')::numeric, max_people = nullif(plan ->> 'max_people', '')::integer,
    price_year = case when plan ? 'price_year' then nullif(plan ->> 'price_year', '')::numeric else price_year end,
    base_people = case when plan ? 'base_people' then nullif(plan ->> 'base_people', '')::integer else base_people end,
    extra_month = case when plan ? 'extra_month' then nullif(plan ->> 'extra_month', '')::numeric else extra_month end,
    extra_year = case when plan ? 'extra_year' then nullif(plan ->> 'extra_year', '')::numeric else extra_year end,
    storage_gb = (plan ->> 'storage_gb')::integer, listed = coalesce((plan ->> 'listed')::boolean, true)
  where id = plan ->> 'id';
  if not found then raise exception 'No such plan'; end if;
  if exists (select 1 from public.plans p where p.id = plan ->> 'id' and p.base_people is not null and (p.price_month is null) <> (p.extra_month is null)) then
    raise exception 'Enter both prices: for the first people, and for each extra person.';
  end if;
end $$;

create or replace function app.site_info() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'signup_open', s.signup_open and exists (select 1 from app.users), -- the platform owner's account comes first
    'trial_days', s.trial_days, 'trial_people', s.trial_people, 'trial_gb', s.trial_gb, 'currency', s.currency, 'contact_email', s.contact_email,
    'unlimited_files', s.files_elsewhere, 'vat_rate', s.vat_rate,
    'plans', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'summary', p.summary, 'price_month', p.price_month, 'price_year', app.year_price(p),
        'base_people', p.base_people, 'extra_month', p.extra_month, 'extra_year', least(p.extra_year, p.extra_month * 12),
        'max_people', p.max_people, 'storage_gb', p.storage_gb, 'server', p.server) order by p.sort, p.name), '[]'::jsonb) from public.plans p where p.listed))
  from app.platform_settings s;
$$;

revoke execute on all functions in schema app from public;
grant execute on function app.uid() to public;
revoke execute on function public.set_billing_details(uuid, jsonb), public.report_payment(uuid, uuid, text, text),
  public.platform_payment_not_found(uuid), public.platform_save_seller(jsonb, numeric) from public;
grant execute on function public.set_billing_details(uuid, jsonb), public.report_payment(uuid, uuid, text, text),
  public.platform_payment_not_found(uuid), public.platform_save_seller(jsonb, numeric) to ea_user;
