-- T2 (partner QA 2026-12-06): conversation creation failed for every role
-- with "new row violates row-level security policy for table
-- message_threads".
--
-- Root cause (proven from the live policy definitions): the hosted client
-- created the thread with PostgREST `insert(...).select().single()`, i.e.
-- `INSERT ... RETURNING *`. Postgres checks RETURNING rows against the
-- table's SELECT policies as well as the INSERT WITH CHECK, and
-- `message_threads_select` is `private.is_thread_participant(id)`. A thread
-- has no participant rows at the moment it is inserted, so the new row
-- could never be returned and the whole INSERT was rejected — even though
-- `message_threads_insert` itself passes for any eligible staff member.
-- The pgTAP suite missed it because it inserts with an explicit id and no
-- RETURNING clause.
--
-- Fix: create the thread, its participant rows and the first message in
-- ONE transaction through this RPC. It is SECURITY INVOKER on purpose:
-- every insert below is still checked by the existing per-table RLS
-- policies (message_threads_insert, message_participants_insert with its
-- same-agency / messaging-role checks, messages_insert, and the
-- restrictive viewer_account_guard), so enforcement stays exactly where it
-- was. The thread insert carries no RETURNING clause — the id is generated
-- here — so only the INSERT policy applies to it. Any failure rolls the
-- whole creation back: no orphan threads without participants.
--
-- Idempotent: create or replace + re-issued grants.

create or replace function public.create_message_thread(
  p_agency_id uuid,
  p_recipient_ids uuid[],
  p_subject text,
  p_body text,
  p_individual_id uuid default null
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_thread_id uuid := gen_random_uuid();
  v_recipients uuid[];
begin
  if v_uid is null then
    raise exception 'Sign in to continue.' using errcode = '42501';
  end if;

  select coalesce(array_agg(distinct r), '{}'::uuid[])
    into v_recipients
    from unnest(coalesce(p_recipient_ids, '{}'::uuid[])) as r
   where r is not null;

  if cardinality(v_recipients) = 0 then
    raise exception 'Choose at least one staff member.' using errcode = '22023';
  end if;
  if v_uid = any(v_recipients) then
    raise exception 'You are already part of the conversation.' using errcode = '22023';
  end if;

  -- No RETURNING: the caller is not a participant yet, so the SELECT
  -- policy could not see this row. message_threads_insert decides.
  insert into public.message_threads (id, agency_id, subject, individual_id, created_by)
  values (v_thread_id, p_agency_id, btrim(coalesce(p_subject, '')), p_individual_id, v_uid);

  -- Seeding: the creator's own row (read up to now), then the recipients.
  -- message_participants_insert re-checks agency, messaging role and the
  -- creator-seeding rule for every row.
  insert into public.message_participants (thread_id, agency_id, user_id, added_by, last_read_at)
  values (v_thread_id, p_agency_id, v_uid, null, now());

  insert into public.message_participants (thread_id, agency_id, user_id, added_by, last_read_at)
  select v_thread_id, p_agency_id, r, v_uid, null
    from unnest(v_recipients) as r;

  -- The first message. clock_timestamp() keeps it strictly newer than the
  -- participants' added_at (transaction time), so recipients see it unread.
  insert into public.messages (thread_id, agency_id, sender_id, kind, body, created_at)
  values (v_thread_id, p_agency_id, v_uid, 'user', btrim(coalesce(p_body, '')), clock_timestamp());

  return v_thread_id;
end;
$$;

revoke all on function public.create_message_thread(uuid, uuid[], text, text, uuid) from public, anon;
grant execute on function public.create_message_thread(uuid, uuid[], text, text, uuid) to authenticated;
