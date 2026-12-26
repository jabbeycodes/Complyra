-- T783 (sim, 2026-12-24): rename a staff-started group conversation.
--
-- message_threads has no UPDATE policy or grant on purpose (20261027151000):
-- a client must not be able to move a thread's agency, person, creator or
-- activity time. Renaming is therefore one narrow function, not a policy.
--
-- Who: anyone in the conversation, the rule that already lets anyone in it
-- add a person. What: a group of three or more people that staff started.
-- A house group keeps its house's name and is renamed with it (D67).
--
-- The rename leaves a visible note in the conversation, like adding someone.
-- The Activity log says who renamed a group but not the names: the log is
-- read by people who are not in the conversation (auditors by design), and a
-- group's name can be about a person served.
--
-- Same wording as src/data/messaging.ts. Idempotent. No table or data change.
-- Roll back: drop function public.rename_message_thread(uuid, text);
begin;

create or replace function public.rename_message_thread(p_thread_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_thread public.message_threads;
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '[[:space:][:cntrl:]]+', ' ', 'g'));
  v_actor text;
begin
  if v_uid is null then
    raise exception 'Sign in to continue.';
  end if;
  -- One answer for "no such conversation" and "not yours".
  if not private.is_thread_participant(p_thread_id)
     or not private.message_thread_gate(p_thread_id) then
    raise exception 'Conversation not found.';
  end if;

  select * into v_thread from public.message_threads where id = p_thread_id for update;
  if not private.can_use_messaging(v_thread.agency_id) then
    raise exception 'You do not have permission to do that.';
  end if;
  if v_thread.kind = 'site_group' then
    raise exception 'This group is named after the house. Its name changes only when the house is renamed.';
  end if;
  if (select count(*) from public.message_participants where thread_id = p_thread_id) < 3 then
    raise exception 'Only a group conversation (three or more people) can be renamed.';
  end if;
  if length(v_name) > 120 then
    raise exception 'Group names are limited to 120 characters.';
  end if;
  if v_name = v_thread.subject then
    return;
  end if;

  update public.message_threads set subject = v_name where id = p_thread_id;

  select coalesce(nullif(btrim(full_name), ''), 'A staff member') into v_actor
  from public.profiles where id = v_uid;
  v_actor := coalesce(v_actor, 'A staff member');

  insert into public.messages (thread_id, agency_id, sender_id, kind, body, created_at)
  values (p_thread_id, v_thread.agency_id, null, 'system',
    case when v_name = '' then format('%s removed this group''s name.', v_actor)
         else format('%s renamed this group to “%s”.', v_actor, v_name) end,
    clock_timestamp());

  perform private.site_group_log(v_thread.agency_id, v_uid, 'message_group.renamed', p_thread_id,
    format('%s renamed a staff group conversation.', v_actor),
    jsonb_build_object('thread_id', p_thread_id, 'source', 'member_rename'));
end;
$$;

revoke all on function public.rename_message_thread(uuid, text) from public, anon;
grant execute on function public.rename_message_thread(uuid, text) to authenticated;

comment on function public.rename_message_thread(uuid, text) is
  'T783: a participant names a staff-started group of three or more (blank = show people''s names). House groups follow the house name (D67).';

commit;
