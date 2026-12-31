-- A free trial is 15 days at most, and is not made longer afterwards.
-- Trials that are already running keep the end date the company was given.
update app.platform_settings set trial_days = least(trial_days, 15);
alter table app.platform_settings alter column trial_days set default 15;
alter table app.platform_settings drop constraint platform_settings_trial_days_check;
alter table app.platform_settings add constraint platform_settings_trial_days_check check (trial_days between 0 and 15);

create or replace function public.platform_save_settings(settings jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.must_be_owner();
  if (settings ->> 'trial_days')::integer not between 0 and 15 then raise exception 'A free trial is 15 days at most.'; end if;
  update app.platform_settings set
    signup_open = (settings ->> 'signup_open')::boolean, trial_days = (settings ->> 'trial_days')::integer,
    trial_people = (settings ->> 'trial_people')::integer, trial_gb = (settings ->> 'trial_gb')::integer,
    currency = upper(btrim(settings ->> 'currency')), payment_instructions = btrim(settings ->> 'payment_instructions'),
    contact_email = lower(btrim(settings ->> 'contact_email')),
    server_people = coalesce((settings ->> 'server_people')::integer, server_people), server_gb = coalesce((settings ->> 'server_gb')::integer, server_gb);
end $$;

create or replace function app.onboard_company(admin uuid, company_name text, country text, size text, plan text, trial_days integer, channels text[]) returns uuid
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
  if trial_days is null or trial_days not between 0 and 15 then raise exception 'A free trial is 15 days at most.'; end if;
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
  -- Installed apps from before this change still have a button for more trial days.
  elsif action = 'extend_trial' then raise exception 'A free trial is 15 days at most.';
  else raise exception 'Unknown action'; end if;
  if not found then raise exception 'That company no longer exists'; end if;
end $$;
