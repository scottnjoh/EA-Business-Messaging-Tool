-- Module 7: scheduled meetings, and workspace admin tools for Settings.
--
-- A meeting is a planned call in a conversation (channel, group or DM). Joining a
-- meeting starts or joins that conversation's call, so all the call rules apply.

create table public.meetings (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  title           text not null check (char_length(btrim(title)) between 1 and 120),
  agenda          text not null default '' check (char_length(agenda) <= 2000),
  starts_at       timestamptz not null,
  duration_min    int not null check (duration_min between 5 and 480),
  created_by      uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  cancelled_at    timestamptz
);
create index meetings_conversation on public.meetings (conversation_id, starts_at);
create index meetings_starts on public.meetings (starts_at);

alter table public.meetings enable row level security;
-- Members of the conversation see its meetings.
create policy "members see meetings" on public.meetings
  for select to authenticated using (public.is_member(conversation_id));

-- Can you change this meeting? Its organiser, or an admin of its conversation.
create function public.can_edit_meeting(m uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.meetings x
    where x.id = m and public.is_member(x.conversation_id)
      and (x.created_by = (select auth.uid()) or public.is_conv_admin(x.conversation_id))
  );
$$;

create function public.schedule_meeting(conv uuid, meeting_title text, meeting_agenda text, starts timestamptz, duration int)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare mid uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if not public.is_member(conv) then raise exception 'Not a member'; end if;
  if not (select allow_calls from public.conversations where id = conv) then
    raise exception 'Calls are turned off here';
  end if;
  if starts < now() - interval '5 minutes' then raise exception 'Pick a time in the future'; end if;
  insert into public.meetings (conversation_id, title, agenda, starts_at, duration_min, created_by)
  values (conv, btrim(meeting_title), coalesce(meeting_agenda, ''), starts, duration, auth.uid())
  returning id into mid;
  return mid;
end $$;

create function public.update_meeting(m uuid, meeting_title text, meeting_agenda text, starts timestamptz, duration int)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_edit_meeting(m) then raise exception 'Only the organiser or an admin can change this meeting'; end if;
  update public.meetings
     set title = btrim(meeting_title), agenda = coalesce(meeting_agenda, ''), starts_at = starts,
         duration_min = duration, updated_at = now()
   where id = m and cancelled_at is null;
end $$;

create function public.cancel_meeting(m uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_edit_meeting(m) then raise exception 'Only the organiser or an admin can cancel this meeting'; end if;
  update public.meetings set cancelled_at = now(), updated_at = now() where id = m and cancelled_at is null;
end $$;

-- ---------- Workspace admin (Settings -> Workspace) ----------

-- Workspace admins can make others admins or members. The last admin cannot step down.
create function public.set_workspace_role(member uuid, new_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_workspace_admin() then raise exception 'Only workspace admins can change roles'; end if;
  if new_role not in ('member', 'admin') then raise exception 'Unknown role'; end if;
  if new_role = 'member'
     and (select role from public.profiles where id = member) = 'admin'
     and (select count(*) from public.profiles where role = 'admin') <= 1 then
    raise exception 'The workspace needs at least one admin';
  end if;
  update public.profiles set role = new_role where id = member;
end $$;

-- ---------- Access ----------

revoke all on public.meetings from anon, authenticated;
grant select on public.meetings to authenticated;
grant all on public.meetings to service_role;

revoke execute on function public.can_edit_meeting(uuid), public.schedule_meeting(uuid, text, text, timestamptz, int),
  public.update_meeting(uuid, text, text, timestamptz, int), public.cancel_meeting(uuid),
  public.set_workspace_role(uuid, text) from public, anon;
grant execute on function public.can_edit_meeting(uuid), public.schedule_meeting(uuid, text, text, timestamptz, int),
  public.update_meeting(uuid, text, text, timestamptz, int), public.cancel_meeting(uuid),
  public.set_workspace_role(uuid, text) to authenticated;

alter publication supabase_realtime add table public.meetings;
