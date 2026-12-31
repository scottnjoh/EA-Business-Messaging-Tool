-- Module 5: audio calls, call history and call notes.
--
-- The audio itself goes through LiveKit (WebRTC). The database keeps who is in which
-- call (for ringing, the "Live" bar and call history) and each person's call notes.
-- A LiveKit access token is only given out by the "call-token" Edge Function, and only
-- to members of the call's conversation (see supabase/functions/call-token).

create table public.calls (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  started_by      uuid not null references public.profiles (id) on delete cascade,
  started_at      timestamptz not null default now(),
  ended_at        timestamptz
);
-- At most one live call per conversation.
create unique index calls_one_live on public.calls (conversation_id) where ended_at is null;
create index calls_conversation on public.calls (conversation_id, started_at desc);

create table public.call_participants (
  call_id    uuid not null references public.calls (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  -- ringing: being called; joined: in the call; left: was in it; declined / missed: never joined
  state      text not null check (state in ('ringing', 'joined', 'left', 'declined', 'missed')),
  invited_by uuid references public.profiles (id) on delete set null,
  joined_at  timestamptz,
  left_at    timestamptz,
  updated_at timestamptz not null default now(),
  primary key (call_id, user_id)
);
create index call_participants_user on public.call_participants (user_id);

-- Notes taken during a call. Private to their author unless shared to the call chat.
create table public.call_notes (
  id          uuid primary key default gen_random_uuid(),
  call_id     uuid not null references public.calls (id) on delete cascade,
  author_id   uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  body        text not null check (char_length(body) <= 4000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  shared_message_id uuid references public.messages (id) on delete set null
);
create index call_notes_call on public.call_notes (call_id, created_at);

alter table public.calls enable row level security;
alter table public.call_participants enable row level security;
alter table public.call_notes enable row level security;

-- Members of the conversation see its calls and who took part.
create policy "members see calls" on public.calls
  for select to authenticated using (public.is_member(conversation_id));
create policy "members see call participants" on public.call_participants
  for select to authenticated
  using (exists (select 1 from public.calls c where c.id = call_id and public.is_member(c.conversation_id)));
-- Notes: only your own (sharing copies the text into a chat message).
create policy "see own notes" on public.call_notes
  for select to authenticated using (author_id = (select auth.uid()));

-- ---------- Functions ----------

-- Is this call live, and are you a member of its conversation?
create function public.call_conversation(call uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select conversation_id from public.calls where id = call and public.is_member(conversation_id);
$$;

-- End a call once nobody is left in it; anyone still ringing missed it.
create function public.end_call_if_empty(call uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.call_participants where call_id = call and state = 'joined' and updated_at > now() - interval '3 minutes') then
    update public.calls set ended_at = now() where id = call and ended_at is null;
    update public.call_participants set state = 'missed', updated_at = now() where call_id = call and state = 'ringing';
  end if;
end $$;

-- Start a call in a conversation (or join the one already live). Returns the call id.
-- In a DM the other person is rung; in channels and groups people join from the "Live" bar.
create function public.start_call(conv uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me  uuid := auth.uid();
  cid uuid;
  c   public.conversations;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if not public.is_member(conv) then raise exception 'Not a member'; end if;
  select * into c from public.conversations where id = conv;
  if not c.allow_calls then raise exception 'Calls are turned off here'; end if;
  -- A call where nobody has checked in for 3 minutes is over (for example, everyone closed the app).
  perform public.end_call_if_empty(k.id) from public.calls k where k.conversation_id = conv and k.ended_at is null;
  select id into cid from public.calls where conversation_id = conv and ended_at is null;
  if cid is null then
    insert into public.calls (conversation_id, started_by) values (conv, me) returning id into cid;
    if c.kind = 'dm' then
      insert into public.call_participants (call_id, user_id, state, invited_by)
      select cid, m.user_id, 'ringing', me from public.conversation_members m where m.conversation_id = conv and m.user_id <> me;
    end if;
  end if;
  insert into public.call_participants (call_id, user_id, state, joined_at)
  values (cid, me, 'joined', now())
  on conflict (call_id, user_id) do update set state = 'joined', joined_at = coalesce(public.call_participants.joined_at, now()), left_at = null, updated_at = now();
  return cid;
end $$;

-- Join a live call (accepting a ring, or from the "Live" bar).
create function public.join_call(call uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.call_conversation(call) is null then raise exception 'Not a member'; end if;
  if exists (select 1 from public.calls where id = call and ended_at is not null) then raise exception 'This call has ended'; end if;
  insert into public.call_participants (call_id, user_id, state, joined_at)
  values (call, auth.uid(), 'joined', now())
  on conflict (call_id, user_id) do update set state = 'joined', joined_at = coalesce(public.call_participants.joined_at, now()), left_at = null, updated_at = now();
end $$;

-- Leave (or hang up). The call ends when the last person leaves.
create function public.leave_call(call uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.call_participants set state = 'left', left_at = now(), updated_at = now()
  where call_id = call and user_id = auth.uid() and state = 'joined';
  perform public.end_call_if_empty(call);
end $$;

-- Decline a ring. In a DM that ends the call for the caller too.
create function public.decline_call(call uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare k public.conversations;
begin
  update public.call_participants set state = 'declined', updated_at = now()
  where call_id = call and user_id = auth.uid() and state = 'ringing';
  select v.* into k from public.conversations v join public.calls c on c.conversation_id = v.id where c.id = call;
  if k.kind = 'dm' then
    update public.call_participants set state = 'left', left_at = now(), updated_at = now() where call_id = call and state = 'joined';
    perform public.end_call_if_empty(call);
  end if;
end $$;

-- "Add people": ring members of the conversation who aren't in the call.
create function public.ring(call uuid, user_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare conv uuid := public.call_conversation(call);
begin
  if conv is null then raise exception 'Not a member'; end if;
  if not exists (select 1 from public.call_participants where call_id = call and user_id = auth.uid() and state = 'joined') then
    raise exception 'Join the call first';
  end if;
  insert into public.call_participants (call_id, user_id, state, invited_by)
  select call, m.user_id, 'ringing', auth.uid()
  from public.conversation_members m
  where m.conversation_id = conv and m.user_id = any(user_ids)
  on conflict (call_id, user_id) do update set state = 'ringing', invited_by = excluded.invited_by, updated_at = now()
  where public.call_participants.state in ('left', 'declined', 'missed');
end $$;

-- Keep your place in the call fresh (the app calls this every 30 seconds while you're in it).
create function public.call_heartbeat(call uuid) returns void
language sql security definer set search_path = '' as $$
  update public.call_participants set updated_at = now() where call_id = call and user_id = auth.uid() and state = 'joined';
$$;

-- Save a note (new when note_id is null). Notes autosave while you type.
create function public.save_call_note(call uuid, note_id uuid, note_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare nid uuid := note_id;
begin
  if public.call_conversation(call) is null then raise exception 'Not a member'; end if;
  if char_length(note_body) > 4000 then raise exception 'Notes can be up to 4000 characters'; end if;
  if nid is null then
    insert into public.call_notes (call_id, author_id, body) values (call, auth.uid(), note_body) returning id into nid;
  else
    update public.call_notes set body = note_body, updated_at = now() where id = nid and author_id = auth.uid() and call_id = call;
    if not found then raise exception 'Note not found'; end if;
  end if;
  return nid;
end $$;

create function public.delete_call_note(note_id uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.call_notes where id = note_id and author_id = auth.uid();
$$;

-- Share a note to the call's chat (its conversation). Returns the message id.
create function public.share_call_note(note_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  n   public.call_notes;
  conv uuid;
  mid uuid;
begin
  select * into n from public.call_notes where id = note_id and author_id = auth.uid();
  if n.id is null then raise exception 'Note not found'; end if;
  conv := public.call_conversation(n.call_id);
  if conv is null then raise exception 'Not a member'; end if;
  if char_length(btrim(n.body)) = 0 then raise exception 'The note is empty'; end if;
  if (select posting from public.conversations where id = conv) = 'admins' and not public.is_conv_admin(conv) then
    raise exception 'Only admins can post here';
  end if;
  insert into public.messages (conversation_id, author_id, body)
  values (conv, auth.uid(), left('📝 **Call note**' || E'\n' || n.body, 4000))
  returning id into mid;
  update public.call_notes set shared_message_id = mid where id = n.id;
  return mid;
end $$;

-- ---------- Access ----------

revoke all on public.calls, public.call_participants, public.call_notes from anon, authenticated;
grant select on public.calls, public.call_participants, public.call_notes to authenticated;
grant all on public.calls, public.call_participants, public.call_notes to service_role;

revoke execute on function public.end_call_if_empty(uuid) from public, anon, authenticated;
revoke execute on function public.call_conversation(uuid), public.start_call(uuid), public.join_call(uuid), public.leave_call(uuid),
  public.decline_call(uuid), public.ring(uuid, uuid[]), public.call_heartbeat(uuid), public.save_call_note(uuid, uuid, text),
  public.delete_call_note(uuid), public.share_call_note(uuid) from public, anon;
grant execute on function public.call_conversation(uuid), public.start_call(uuid), public.join_call(uuid), public.leave_call(uuid),
  public.decline_call(uuid), public.ring(uuid, uuid[]), public.call_heartbeat(uuid), public.save_call_note(uuid, uuid, text),
  public.delete_call_note(uuid), public.share_call_note(uuid) to authenticated;

alter table public.call_participants replica identity full;
alter publication supabase_realtime add table public.calls, public.call_participants;
