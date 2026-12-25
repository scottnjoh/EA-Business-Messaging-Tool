-- Parley migration 12: a free relay (TURN) server for calls, from Turnix (no card needed).
--
-- Some networks (many mobile networks, office firewalls) block direct calls, so nobody
-- hears each other. A relay passes the call through instead. The database asks Turnix
-- for short-lived relay passwords when someone joins a call, and keeps them for a few
-- hours. Your Turnix API token is stored encrypted in Supabase Vault, never in the app.
--
-- Before you run this: replace PASTE_YOUR_TURNIX_TOKEN_HERE at the bottom with your token.
-- Safe to run more than once (run it again with a new token to change it).

-- Lets the database call Turnix's website.
do $$ begin
  create extension if not exists http with schema extensions;
exception when others then
  raise notice 'http extension not available here: %', sqlerrm;
end $$;

-- The last relay passwords Turnix gave us (one row).
create table if not exists public.turn_cache (
  id         int primary key default 1 check (id = 1),
  servers    jsonb not null,
  expires_at timestamptz not null
);
alter table public.turn_cache enable row level security; -- no policies: only the functions below read it

-- Save (or replace) the Turnix API token in Vault.
create or replace function public.set_turnix_token(token text) returns text
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  if token is null or token = '' or token like 'PASTE_%' then
    return 'No token given: paste your Turnix API token where it says PASTE_YOUR_TURNIX_TOKEN_HERE.';
  end if;
  select id into sid from vault.secrets where name = 'turnix_api_token';
  if sid is null then
    perform vault.create_secret(token, 'turnix_api_token', 'Turnix API token for call relays');
  else
    perform vault.update_secret(sid, token);
  end if;
  delete from public.turn_cache;
  return 'Token saved.';
end $$;
revoke execute on function public.set_turnix_token(text) from public, anon, authenticated;

-- Fresh relay servers from Turnix, cached until two hours before they expire.
create or replace function public.turnix_servers() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  tok text;
  res record;
  body jsonb;
  cached public.turn_cache;
begin
  select * into cached from public.turn_cache where id = 1;
  if cached.id is not null and cached.expires_at > now() + interval '2 hours' then
    return cached.servers;
  end if;
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'turnix_api_token';
  if tok is null then return '[]'::jsonb; end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '6000');
  select * into res from extensions.http((
    'POST', 'https://turnix.io/api/v1/credentials/ice',
    array[extensions.http_header('Authorization', 'Bearer ' || tok)],
    'application/json', '{"ttl": 43200, "room": "parley"}'
  )::extensions.http_request);
  if res.status <> 200 then
    raise warning 'Turnix answered %: %', res.status, left(res.content, 300);
    return coalesce(cached.servers, '[]'::jsonb); -- keep using the last ones if they still work
  end if;
  body := res.content::jsonb;
  insert into public.turn_cache (id, servers, expires_at)
  values (1, body -> 'iceServers', (body ->> 'expiresAt')::timestamptz)
  on conflict (id) do update set servers = excluded.servers, expires_at = excluded.expires_at;
  return body -> 'iceServers';
exception when others then
  raise warning 'Could not get relay servers: %', sqlerrm;
  return coalesce(cached.servers, '[]'::jsonb);
end $$;
revoke execute on function public.turnix_servers() from public, anon, authenticated;

-- What the app asks for when you join a call: Turnix relays plus any added by hand.
create or replace function public.call_ice_servers() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare manual jsonb;
begin
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('urls', urls, 'username', username, 'credential', credential)) order by id), '[]'::jsonb)
    into manual from public.call_ice_servers;
  return public.turnix_servers() || manual;
end $$;
revoke execute on function public.call_ice_servers() from public, anon;
grant execute on function public.call_ice_servers() to authenticated;

-- For the SQL Editor: is the relay working? (Shows no passwords.)
create or replace function public.turn_relay_status() returns text
language plpgsql security definer set search_path = '' as $$
declare s jsonb := public.turnix_servers();
begin
  if jsonb_array_length(s) = 0 then
    return 'Relay NOT ready. Check the token (Turnix -> API Tokens) and run this file again.';
  end if;
  return 'Relay ready: ' || coalesce((select string_agg(u, ', ') from jsonb_array_elements(s) e, jsonb_array_elements_text(e -> 'urls') u where u like 'turn:%'), '?');
end $$;
revoke execute on function public.turn_relay_status() from public, anon, authenticated;

-- ▼▼ Put your Turnix API token here, then press Run. ▼▼
select public.set_turnix_token('PASTE_YOUR_TURNIX_TOKEN_HERE') as token, public.turn_relay_status() as relay;
