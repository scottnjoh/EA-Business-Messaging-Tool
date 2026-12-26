-- Repeating meetings, messages sent later, and messages saved for later (with reminders).

-- ---------------------------------------------------------------- Repeating meetings
-- Every date is an ordinary meeting, so joining, reminders and changing one of them work as
-- before. The dates of one series share its id. The app works the dates out, because "every
-- Monday at 9" follows the organiser's own clock, also when summer time starts.

alter table public.meetings add column series_id uuid;
create index meetings_series on public.meetings (series_id, starts_at) where series_id is not null;

create function public.schedule_meetings(conv uuid, meeting_title text, meeting_agenda text, starts timestamptz[], duration int) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  first_id uuid;
  one uuid;
  series uuid := gen_random_uuid();
  t timestamptz;
begin
  if starts is null or cardinality(starts) not between 1 and 60 then raise exception 'A meeting can repeat up to 60 times.'; end if;
  if array_position(starts, null) is not null then raise exception 'Pick a date and time.'; end if;
  foreach t in array starts loop
    if t > now() + interval '2 years' then raise exception 'Meetings can be planned up to two years ahead.'; end if;
    one := public.schedule_meeting(conv, meeting_title, meeting_agenda, t, duration); -- checks who may do this
    first_id := coalesce(first_id, one);
    if cardinality(starts) > 1 then update public.meetings set series_id = series where id = one; end if;
  end loop;
  return first_id;
end $$;

-- Cancels this meeting and the later ones of its series.
create function public.cancel_meeting_series(m uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare x public.meetings;
begin
  if not public.can_edit_meeting(m) then raise exception 'Only the organiser or an admin can cancel this meeting'; end if;
  select * into x from public.meetings where id = m;
  update public.meetings set cancelled_at = now(), updated_at = now()
   where cancelled_at is null and (id = m or (series_id = x.series_id and conversation_id = x.conversation_id and starts_at >= x.starts_at));
end $$;

create or replace function public.list_meetings(since timestamptz) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'conversation_id', m.conversation_id, 'title', m.title, 'agenda', m.agenda, 'series_id', m.series_id,
      'starts_at', m.starts_at, 'duration_min', m.duration_min, 'created_by', m.created_by, 'cancelled_at', m.cancelled_at) order by m.starts_at), '[]'::jsonb)
  from (select * from public.meetings where starts_at >= since order by starts_at limit 1500) m;
$$;

-- ---------------------------------------------------------------- Messages sent later
-- Only their writer sees them. The server posts them at their time, as that person, so every
-- rule that holds for writing a message then still holds (server/src/later.mjs).

create table app.scheduled_messages (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  body            text not null check (char_length(btrim(body)) between 1 and 4000),
  send_at         timestamptz not null,
  error           text, -- why it could not be sent; it then waits for its writer
  created_at      timestamptz not null default now()
);
create index scheduled_messages_due on app.scheduled_messages (send_at) where error is null;
create index scheduled_messages_user on app.scheduled_messages (user_id);

create function public.schedule_message(conv uuid, body text, send_at timestamptz) returns uuid
language plpgsql security definer set search_path = '' as $$
declare mid uuid;
begin
  if not public.is_member(conv) then raise exception 'Not a member'; end if;
  if char_length(btrim(coalesce(body, ''))) not between 1 and 4000 then raise exception 'Message must be 1 to 4000 characters.'; end if;
  if send_at is null or send_at < now() - interval '1 minute' then raise exception 'Pick a time in the future.'; end if;
  if send_at > now() + interval '1 year' then raise exception 'Pick a time within a year.'; end if;
  if (select count(*) from app.scheduled_messages s where s.user_id = app.uid()) >= 100 then raise exception 'You can have up to 100 messages waiting.'; end if;
  insert into app.scheduled_messages (user_id, conversation_id, body, send_at) values (app.uid(), conv, schedule_message.body, schedule_message.send_at) returning id into mid;
  return mid;
end $$;

create function public.list_scheduled_messages() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'conversation_id', s.conversation_id, 'body', s.body, 'send_at', s.send_at, 'error', s.error) order by s.send_at), '[]'::jsonb)
  from app.scheduled_messages s where s.user_id = app.uid();
$$;

create function public.delete_scheduled_message(mid uuid) returns void
language sql security definer set search_path = '' as $$
  delete from app.scheduled_messages where id = mid and user_id = app.uid();
$$;

-- ---------------------------------------------------------------- Saved messages and reminders

create table app.saved_messages (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  message_id uuid not null references public.messages (id) on delete cascade,
  remind_at  timestamptz,
  saved_at   timestamptz not null default now(),
  primary key (user_id, message_id)
);
create index saved_messages_message on app.saved_messages (message_id);

create function public.save_message(mid uuid, remind timestamptz default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.messages m where m.id = mid and m.deleted_at is null and public.is_member(m.conversation_id)) then
    raise exception 'That message isn’t available.';
  end if;
  if remind is not null and remind < now() - interval '1 minute' then raise exception 'Pick a time in the future.'; end if;
  if (select count(*) from app.saved_messages s where s.user_id = app.uid()) >= 1000 then raise exception 'You have saved 1000 messages. Remove some first.'; end if;
  insert into app.saved_messages (user_id, message_id, remind_at) values (app.uid(), mid, remind)
  on conflict (user_id, message_id) do update set remind_at = excluded.remind_at;
end $$;

create function public.unsave_message(mid uuid) returns void
language sql security definer set search_path = '' as $$
  delete from app.saved_messages where message_id = mid and user_id = app.uid();
$$;

-- Only messages you can still see: leaving a chat hides what you saved from it.
create function public.list_saved_messages() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('remind_at', s.remind_at, 'saved_at', s.saved_at, 'message', public.message_json(m)) order by s.saved_at desc), '[]'::jsonb)
  from app.saved_messages s join public.messages m on m.id = s.message_id
  where s.user_id = app.uid() and m.deleted_at is null and public.is_member(m.conversation_id);
$$;

-- Your other open apps hear about changes (never the text).
create trigger live_scheduled_messages after insert or update or delete on app.scheduled_messages
  for each row execute function app.notify_change('user_id');
create trigger live_saved_messages after insert or update or delete on app.saved_messages
  for each row execute function app.notify_change('user_id');

-- ---------------------------------------------------------------- Access

revoke all on app.scheduled_messages, app.saved_messages from public, ea_user;
revoke execute on function
  public.schedule_meetings(uuid, text, text, timestamptz[], int), public.cancel_meeting_series(uuid),
  public.schedule_message(uuid, text, timestamptz), public.list_scheduled_messages(), public.delete_scheduled_message(uuid),
  public.save_message(uuid, timestamptz), public.unsave_message(uuid), public.list_saved_messages() from public;
grant execute on function
  public.schedule_meetings(uuid, text, text, timestamptz[], int), public.cancel_meeting_series(uuid),
  public.schedule_message(uuid, text, timestamptz), public.list_scheduled_messages(), public.delete_scheduled_message(uuid),
  public.save_message(uuid, timestamptz), public.unsave_message(uuid), public.list_saved_messages() to ea_user;
