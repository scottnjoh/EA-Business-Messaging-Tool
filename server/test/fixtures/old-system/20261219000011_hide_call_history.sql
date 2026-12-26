-- Parley migration 11: delete calls from your own call history, or clear it.
--
-- This only hides calls for you. Other people keep their own history, and notes
-- you took stay attached to the call (a hidden call's notes are hidden with it).
-- Live calls can't be hidden. Safe to run more than once.

create table if not exists public.hidden_calls (
  user_id   uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  call_id   uuid not null references public.calls (id) on delete cascade,
  hidden_at timestamptz not null default now(),
  primary key (user_id, call_id)
);
alter table public.hidden_calls enable row level security;
grant select on public.hidden_calls to authenticated;

drop policy if exists "see own hidden calls" on public.hidden_calls;
create policy "see own hidden calls" on public.hidden_calls
  for select to authenticated using (user_id = (select auth.uid()));

-- Hide these finished calls from your history.
create or replace function public.hide_calls(call_ids uuid[]) returns void
language sql security definer set search_path = '' as $$
  insert into public.hidden_calls (user_id, call_id)
  select auth.uid(), c.id from public.calls c
  where c.id = any (call_ids) and c.ended_at is not null and public.is_member(c.conversation_id)
  on conflict do nothing;
$$;

-- Clear your whole call history (every finished call you can see).
create or replace function public.clear_call_history() returns void
language sql security definer set search_path = '' as $$
  insert into public.hidden_calls (user_id, call_id)
  select auth.uid(), c.id from public.calls c
  where c.ended_at is not null and public.is_member(c.conversation_id)
  on conflict do nothing;
$$;

revoke execute on function public.hide_calls(uuid[]), public.clear_call_history() from public, anon;
grant execute on function public.hide_calls(uuid[]), public.clear_call_history() to authenticated;
