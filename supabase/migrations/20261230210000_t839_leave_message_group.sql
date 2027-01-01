-- T839 (sim, 2026-12-30): leave a staff-started group conversation.
--
-- "Hide" only sets the person's own hidden_at: they stay a member and the
-- conversation comes back with the next message. Leaving ends the membership.
--
-- message_participants has no DELETE policy or grant on purpose
-- (20261027151000). Leaving is therefore one narrow function, like renaming
-- (20261224190000): it removes only the caller's own row. Every messaging
-- policy reads private.is_thread_participant, so from that moment the caller
-- can no longer read, write in, or add people to the conversation.
--
-- Who: anyone in a group of three or more people that staff started. A house
-- group follows its house (D67); the sync would put the person straight back.
--
-- No message is changed or removed. The people still in the group keep all of
-- them and see a note that the person left. The Activity log says who left a
-- group but not its name, as for a rename.
--
-- Same wording as src/data/messaging.ts. Idempotent. No table or data change.
-- Roll back: drop function public.leave_message_thread(uuid);
begin;

create or replace function public.leave_message_thread(p_thread_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_thread public.message_threads;
  v_actor text;
begin
  if v_uid is null then
    raise exception 'Sign in to continue.';
  end if;

  -- Lock first, then check: two people leaving at once are counted one after
  -- the other, and a double tap finds the membership already gone.
  select * into v_thread from public.message_threads where id = p_thread_id for update;
  -- One answer for "no such conversation" and "not yours".
  if not found
     or not private.is_thread_participant(p_thread_id)
     or not private.message_thread_gate(p_thread_id) then
    raise exception 'Conversation not found.';
  end if;
  if not private.can_use_messaging(v_thread.agency_id) then
    raise exception 'You do not have permission to do that.';
  end if;
  if v_thread.kind = 'site_group' then
    raise exception 'House groups follow house assignments. You leave this group when your assignment to or oversight of this house ends.';
  end if;
  if (select count(*) from public.message_participants where thread_id = p_thread_id) < 3 then
    raise exception 'Only a group conversation (three or more people) can be left. You can hide this one instead.';
  end if;

  delete from public.message_participants
  where thread_id = p_thread_id and user_id = v_uid;

  select coalesce(nullif(btrim(full_name), ''), 'A staff member') into v_actor
  from public.profiles where id = v_uid;
  v_actor := coalesce(v_actor, 'A staff member');

  insert into public.messages (thread_id, agency_id, sender_id, kind, body, created_at)
  values (p_thread_id, v_thread.agency_id, null, 'system',
    format('%s left this conversation.', v_actor), clock_timestamp());

  perform private.site_group_log(v_thread.agency_id, v_uid, 'message_group.member_left', p_thread_id,
    format('%s left a staff group conversation.', v_actor),
    jsonb_build_object('thread_id', p_thread_id, 'user_id', v_uid, 'source', 'member_leave'));
end;
$$;

revoke all on function public.leave_message_thread(uuid) from public, anon;
grant execute on function public.leave_message_thread(uuid) to authenticated;

comment on function public.leave_message_thread(uuid) is
  'T839: a participant leaves a staff-started group of three or more; removes only their own membership and keeps every message. House groups follow house assignments (D67).';

commit;
