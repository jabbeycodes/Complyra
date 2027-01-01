-- ============================================================================
-- T2 (safety-critical blocker) + D67 (founder ruling 2026-12-17).
--
-- Supersedes PR #416's 20261207160000_create_message_thread_rpc.sql, which
-- was never applied to hosted. Its RPC is carried here (same signature) with
-- plain-language refusals added; #416 can close without merging.
--
-- ── T2: starting a conversation failed for every staff seat ─────────────
-- Root cause (confirmed against the LIVE hosted policies 2026-12-17): the
-- hosted client created the thread with PostgREST insert(...).select(),
-- i.e. INSERT ... RETURNING. Postgres checks RETURNING rows against the
-- table's SELECT policies, and message_threads_select is
-- private.is_thread_participant(id). A brand-new thread has no participant
-- rows yet, so the INSERT was always refused with "new row violates
-- row-level security policy for table message_threads" — and throwIf()
-- passed that raw text straight to the screen.
--
-- Fix: public.create_message_thread() writes the thread (id generated
-- inside, no RETURNING), the creator's and recipients' participant rows and
-- the first message in ONE transaction. SECURITY INVOKER on purpose: every
-- row is still decided by the existing per-table RLS (same-agency,
-- messages.use, auditor exclusion, creator seeding, viewer guard). A
-- refusal is re-raised as a plain sentence (errcode P0001), never policy
-- text, and rolls the whole creation back (no orphan threads).
--
-- ── D67: one staff group per program site ────────────────────────────────
-- Every site gets ONE message thread of kind 'site_group', named exactly
-- after the site (renamed with it). Membership is RULE-BASED, never manual
-- (the dynamic-group pattern): a person is a member of a site's group when
--   * they hold a current membership in the site's agency (expires_on),
--     their profile is active, and their role can use messaging
--     (messages.use on the agency role, auditors never), AND
--   * the site is their membership HOME (memberships.site_id), OR they hold
--     a current house-level staff_assignments row for it
--     (individual_id is null, starts_on <= today <= ends_on, Central).
-- private.site_group_member(site, user) is that rule, in one place.
--
-- Materialised + enforced live:
--   * message_participants rows are the materialised membership (they also
--     carry each member's read/hide state). Triggers on sites, memberships,
--     staff_assignments and profiles.active re-sync the affected person at
--     the moment of change; an hourly pg_cron reconcile catches changes
--     that happen by DATE alone (an assignment whose start day arrives, an
--     ends_on that passes, a membership that expires).
--   * READ / POST is additionally gated LIVE by the rule (restrictive
--     policies below), so an ended assignment loses access at once even
--     before the reconcile removes the participant row.
--   * Clients can never add or remove group members or create a group:
--     restrictive policies refuse participant inserts into a site group and
--     any client-created thread that is not kind 'direct'.
--   * Every group creation, rename and membership change is written to the
--     Activity log (audit_events): actor_id = the signed-in person whose
--     change caused it, or NULL for the system (scheduled reconcile,
--     backfill, service-role writes), with metadata.actor = 'staff' |
--     'system' and metadata.source naming the cause. Members also see a
--     visible "joined / left" note in the group (not for the initial
--     member list of a brand-new group).
--
-- Idempotent: add-column-if-not-exists, create-or-replace, drop-if-exists.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Thread kinds.
-- ----------------------------------------------------------------------------

alter table public.message_threads
  add column if not exists kind text not null default 'direct',
  add column if not exists site_id uuid references public.sites(id) on delete set null;

-- A site group is created by the system, so it has no creating staff member.
alter table public.message_threads alter column created_by drop not null;

alter table public.message_threads drop constraint if exists message_threads_kind_check;
alter table public.message_threads add constraint message_threads_kind_check check (
  kind in ('direct', 'site_group')
  and (kind = 'site_group' or (site_id is null and created_by is not null))
);

create unique index if not exists message_threads_one_group_per_site
  on public.message_threads (site_id)
  where kind = 'site_group';

-- ----------------------------------------------------------------------------
-- 2. The membership rule (one place) and the live gate.
-- ----------------------------------------------------------------------------

create or replace function private.site_group_member(p_site_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_site_id is not null and p_user_id is not null and exists (
    select 1
    from public.sites s
    join public.memberships m
      on m.agency_id = s.agency_id and m.user_id = p_user_id
    join public.profiles p
      on p.id = m.user_id
    join public.agency_roles ar
      on ar.agency_id = m.agency_id
     and ar.template_key = coalesce(m.role_key, m.role::text)
    where s.id = p_site_id
      and p.active
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      and coalesce(m.role_key, m.role::text) in (
        'administrator', 'compliance_admin', 'program_manager',
        'house_manager', 'nurse', 'dsp', 'hr'
      )
      and coalesce((ar.permissions ->> 'messages.use')::boolean, false)
      and (
        m.site_id = s.id
        or exists (
          select 1
          from public.staff_assignments a
          where a.agency_id = s.agency_id
            and a.user_id = p_user_id
            and a.individual_id is null
            and a.site_id = s.id
            and a.starts_on <= (now() at time zone 'America/Chicago')::date
            and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Chicago')::date)
        )
      )
  );
$$;

create or replace function private.thread_is_site_group(p_thread_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.message_threads t
    where t.id = p_thread_id and t.kind = 'site_group'
  );
$$;

-- True for direct threads (participants-only RLS already decides those);
-- for a site group, true only while the caller is a member by the rule.
create or replace function private.message_thread_gate(p_thread_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select case
      when t.kind = 'site_group'
        then t.site_id is not null and private.site_group_member(t.site_id, auth.uid())
      else true
    end
    from public.message_threads t
    where t.id = p_thread_id
  ), true);
$$;

-- ----------------------------------------------------------------------------
-- 3. Activity-log wording.
-- ----------------------------------------------------------------------------

create or replace function private.site_group_cause(p_actor_name text, p_source text)
returns text
language sql
stable
as $$
  select case p_source
    when 'site_created' then
      case when p_actor_name is null then ' when the house was added'
           else format(' when %s added the house', p_actor_name) end
    when 'site_renamed' then
      case when p_actor_name is null then ' when the house was renamed'
           else format(' when %s renamed the house', p_actor_name) end
    when 'site_removed' then
      case when p_actor_name is null then ' because the house was removed'
           else format(' because %s removed the house', p_actor_name) end
    when 'staff_assignment' then
      case when p_actor_name is null then ' after a house assignment changed'
           else format(' after %s changed a house assignment', p_actor_name) end
    when 'membership' then
      case when p_actor_name is null then ' after a home house, role or access change'
           else format(' after %s changed a home house, role or access', p_actor_name) end
    when 'profile' then
      case when p_actor_name is null then ' after a staff account was turned on or off'
           else format(' after %s turned a staff account on or off', p_actor_name) end
    when 'scheduled_sync' then ' by the scheduled assignment check (a start date, end date or access expiry was reached)'
    when 'backfill' then ' when house staff groups were set up'
    else ''
  end;
$$;

create or replace function private.site_group_log(
  p_agency_id uuid,
  p_actor uuid,
  p_action text,
  p_thread_id uuid,
  p_detail text,
  p_metadata jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := (select id from public.profiles where id = p_actor);
begin
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (p_agency_id, v_actor, p_action, 'message_thread', p_thread_id, p_detail,
    coalesce(p_metadata, '{}'::jsonb)
      || jsonb_build_object('actor', case when v_actor is null then 'system' else 'staff' end));
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Group lifecycle.
-- ----------------------------------------------------------------------------

-- The site's group, created (and logged) if missing. NULL when the site is gone.
create or replace function private.ensure_site_group(p_site_id uuid, p_actor uuid, p_source text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_site public.sites;
  v_thread uuid;
  v_actor_name text;
begin
  select * into v_site from public.sites where id = p_site_id;
  if v_site.id is null then
    return null;
  end if;

  select id into v_thread from public.message_threads
  where kind = 'site_group' and site_id = p_site_id;
  if v_thread is not null then
    return v_thread;
  end if;

  insert into public.message_threads (agency_id, subject, individual_id, created_by, kind, site_id)
  values (v_site.agency_id, left(btrim(v_site.name), 120), null, null, 'site_group', v_site.id)
  on conflict (site_id) where kind = 'site_group' do nothing
  returning id into v_thread;

  if v_thread is null then
    -- Lost a race with a concurrent creator; theirs is the group.
    select id into v_thread from public.message_threads
    where kind = 'site_group' and site_id = p_site_id;
    return v_thread;
  end if;

  select nullif(btrim(full_name), '') into v_actor_name from public.profiles where id = p_actor;
  perform private.site_group_log(v_site.agency_id, p_actor, 'message_group.created', v_thread,
    format('Staff group "%s" was created automatically for the house%s.',
      left(btrim(v_site.name), 120), private.site_group_cause(v_actor_name, p_source)),
    jsonb_build_object('thread_id', v_thread, 'site_id', v_site.id, 'source', p_source));
  return v_thread;
end;
$$;

-- Bring ONE person's membership of ONE site's group in line with the rule.
create or replace function private.sync_site_group_member(
  p_site_id uuid,
  p_user_id uuid,
  p_actor uuid,
  p_source text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_should boolean := private.site_group_member(p_site_id, p_user_id);
  v_thread public.message_threads;
  v_thread_id uuid;
  v_is boolean;
  v_fresh boolean;
  v_staff text;
  v_actor_name text;
  v_reason text;
begin
  select * into v_thread from public.message_threads
  where kind = 'site_group' and site_id = p_site_id;
  if v_thread.id is null then
    if not v_should then
      return;
    end if;
    v_thread_id := private.ensure_site_group(p_site_id, p_actor, p_source);
    if v_thread_id is null then
      return;
    end if;
    select * into v_thread from public.message_threads where id = v_thread_id;
  end if;

  v_is := exists (
    select 1 from public.message_participants mp
    where mp.thread_id = v_thread.id and mp.user_id = p_user_id
  );
  if v_should = v_is then
    return;
  end if;

  -- The opening member list of a group created in this same transaction is
  -- not narrated in the thread (the Activity log still records each join).
  v_fresh := v_thread.created_at = now();
  select coalesce(nullif(btrim(full_name), ''), 'A staff member') into v_staff
  from public.profiles where id = p_user_id;
  v_staff := coalesce(v_staff, 'A staff member');
  select nullif(btrim(full_name), '') into v_actor_name from public.profiles where id = p_actor;

  if v_should then
    select case
      when exists (
        select 1 from public.memberships m
        where m.agency_id = v_thread.agency_id and m.user_id = p_user_id and m.site_id = p_site_id
      ) then 'home'
      else 'assignment'
    end into v_reason;

    insert into public.message_participants (thread_id, agency_id, user_id, added_by, added_at, last_read_at)
    values (v_thread.id, v_thread.agency_id, p_user_id, null, now(), null)
    on conflict (thread_id, user_id) do nothing;

    if not v_fresh and p_source <> 'backfill' then
      insert into public.messages (thread_id, agency_id, sender_id, kind, body)
      values (v_thread.id, v_thread.agency_id, null, 'system',
        format('%s joined this house group.', v_staff));
    end if;

    perform private.site_group_log(v_thread.agency_id, p_actor, 'message_group.member_joined', v_thread.id,
      format('%s joined the staff group "%s" (%s)%s.',
        v_staff, v_thread.subject,
        case v_reason when 'home' then 'home house' else 'house assignment' end,
        private.site_group_cause(v_actor_name, p_source)),
      jsonb_build_object('thread_id', v_thread.id, 'site_id', p_site_id, 'user_id', p_user_id,
        'reason', v_reason, 'source', p_source));
  else
    delete from public.message_participants
    where thread_id = v_thread.id and user_id = p_user_id;

    insert into public.messages (thread_id, agency_id, sender_id, kind, body)
    values (v_thread.id, v_thread.agency_id, null, 'system',
      format('%s left this house group.', v_staff));

    perform private.site_group_log(v_thread.agency_id, p_actor, 'message_group.member_left', v_thread.id,
      format('%s left the staff group "%s"%s.',
        v_staff, v_thread.subject, private.site_group_cause(v_actor_name, p_source)),
      jsonb_build_object('thread_id', v_thread.id, 'site_id', p_site_id, 'user_id', p_user_id,
        'source', p_source));
  end if;
end;
$$;

-- Whole site: ensure the group, then every candidate (agency staff plus
-- anyone currently in the group).
create or replace function private.sync_site_group(p_site_id uuid, p_actor uuid, p_source text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_site public.sites;
  v_thread uuid;
  v_user uuid;
begin
  select * into v_site from public.sites where id = p_site_id;
  if v_site.id is null then
    return;
  end if;
  v_thread := private.ensure_site_group(p_site_id, p_actor, p_source);
  for v_user in
    select m.user_id from public.memberships m where m.agency_id = v_site.agency_id
    union
    select mp.user_id from public.message_participants mp where mp.thread_id = v_thread
  loop
    perform private.sync_site_group_member(p_site_id, v_user, p_actor, p_source);
  end loop;
end;
$$;

-- One person, every site group in one agency.
create or replace function private.sync_site_groups_for_user(
  p_agency_id uuid,
  p_user_id uuid,
  p_actor uuid,
  p_source text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_site uuid;
begin
  if p_agency_id is null or p_user_id is null then
    return;
  end if;
  for v_site in select s.id from public.sites s where s.agency_id = p_agency_id loop
    perform private.sync_site_group_member(v_site, p_user_id, p_actor, p_source);
  end loop;
end;
$$;

-- Everything (scheduled reconcile and backfill). Groups whose site is gone
-- are emptied.
create or replace function private.sync_all_site_groups(p_source text default 'scheduled_sync')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_site uuid;
  v_orphan record;
begin
  for v_site in select s.id from public.sites s order by s.created_at, s.id loop
    perform private.sync_site_group(v_site, null, p_source);
  end loop;
  for v_orphan in
    select mp.thread_id, mp.user_id, mp.agency_id, t.subject
    from public.message_participants mp
    join public.message_threads t on t.id = mp.thread_id
    where t.kind = 'site_group' and t.site_id is null
  loop
    delete from public.message_participants
    where thread_id = v_orphan.thread_id and user_id = v_orphan.user_id;
    perform private.site_group_log(v_orphan.agency_id, null, 'message_group.member_left', v_orphan.thread_id,
      format('%s left the staff group "%s" because the house was removed.',
        coalesce((select nullif(btrim(full_name), '') from public.profiles where id = v_orphan.user_id), 'A staff member'),
        v_orphan.subject),
      jsonb_build_object('thread_id', v_orphan.thread_id, 'site_id', null, 'user_id', v_orphan.user_id,
        'source', p_source));
  end loop;
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. Triggers: membership follows the change at the moment it happens.
--    A sync failure must never block the underlying write (a house, an
--    assignment or a membership change): it is reported as a warning, the
--    live read gate still refuses non-members, and the hourly reconcile
--    repairs the materialised list.
-- ----------------------------------------------------------------------------

create or replace function private.site_groups_on_site()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_thread public.message_threads;
  v_actor_name text;
  v_user uuid;
begin
  begin
    if tg_op = 'INSERT' then
      perform private.sync_site_group(new.id, auth.uid(), 'site_created');
    elsif tg_op = 'UPDATE' then
      if new.name is distinct from old.name then
        select * into v_thread from public.message_threads
        where kind = 'site_group' and site_id = new.id;
        if v_thread.id is not null and v_thread.subject is distinct from left(btrim(new.name), 120) then
          update public.message_threads set subject = left(btrim(new.name), 120)
          where id = v_thread.id;
          select nullif(btrim(full_name), '') into v_actor_name from public.profiles where id = auth.uid();
          perform private.site_group_log(new.agency_id, auth.uid(), 'message_group.renamed', v_thread.id,
            format('Staff group "%s" was renamed to "%s"%s.', v_thread.subject, left(btrim(new.name), 120),
              private.site_group_cause(v_actor_name, 'site_renamed')),
            jsonb_build_object('thread_id', v_thread.id, 'site_id', new.id, 'source', 'site_renamed',
              'previous_name', v_thread.subject, 'name', left(btrim(new.name), 120)));
        end if;
      end if;
    elsif tg_op = 'DELETE' then
      -- BEFORE DELETE: empty the group while it still points at the site.
      select * into v_thread from public.message_threads
      where kind = 'site_group' and site_id = old.id;
      if v_thread.id is not null then
        select nullif(btrim(full_name), '') into v_actor_name from public.profiles where id = auth.uid();
        for v_user in select user_id from public.message_participants where thread_id = v_thread.id loop
          delete from public.message_participants where thread_id = v_thread.id and user_id = v_user;
          perform private.site_group_log(old.agency_id, auth.uid(), 'message_group.member_left', v_thread.id,
            format('%s left the staff group "%s"%s.',
              coalesce((select nullif(btrim(full_name), '') from public.profiles where id = v_user), 'A staff member'),
              v_thread.subject, private.site_group_cause(v_actor_name, 'site_removed')),
            jsonb_build_object('thread_id', v_thread.id, 'site_id', old.id, 'user_id', v_user,
              'source', 'site_removed'));
        end loop;
      end if;
    end if;
  exception when others then
    raise warning 'site staff group sync skipped (%): %', sqlstate, sqlerrm;
  end;
  return coalesce(new, old);
end;
$$;

drop trigger if exists sites_site_group_insert on public.sites;
create trigger sites_site_group_insert
after insert on public.sites
for each row execute function private.site_groups_on_site();

drop trigger if exists sites_site_group_rename on public.sites;
create trigger sites_site_group_rename
after update of name on public.sites
for each row execute function private.site_groups_on_site();

drop trigger if exists sites_site_group_delete on public.sites;
create trigger sites_site_group_delete
before delete on public.sites
for each row execute function private.site_groups_on_site();

create or replace function private.site_groups_on_assignment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    if tg_op in ('UPDATE', 'DELETE') and old.site_id is not null then
      perform private.sync_site_group_member(old.site_id, old.user_id, auth.uid(), 'staff_assignment');
    end if;
    if tg_op in ('INSERT', 'UPDATE') and new.site_id is not null then
      perform private.sync_site_group_member(new.site_id, new.user_id, auth.uid(), 'staff_assignment');
    end if;
  exception when others then
    raise warning 'site staff group sync skipped (%): %', sqlstate, sqlerrm;
  end;
  return coalesce(new, old);
end;
$$;

drop trigger if exists staff_assignments_site_group_sync on public.staff_assignments;
create trigger staff_assignments_site_group_sync
after insert or update or delete on public.staff_assignments
for each row execute function private.site_groups_on_assignment();

create or replace function private.site_groups_on_membership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    if tg_op in ('UPDATE', 'DELETE') then
      perform private.sync_site_groups_for_user(old.agency_id, old.user_id, auth.uid(), 'membership');
    end if;
    if tg_op in ('INSERT', 'UPDATE')
       and (tg_op = 'INSERT' or new.agency_id is distinct from old.agency_id
            or new.user_id is distinct from old.user_id) then
      perform private.sync_site_groups_for_user(new.agency_id, new.user_id, auth.uid(), 'membership');
    end if;
  exception when others then
    raise warning 'site staff group sync skipped (%): %', sqlstate, sqlerrm;
  end;
  return coalesce(new, old);
end;
$$;

drop trigger if exists memberships_site_group_sync on public.memberships;
create trigger memberships_site_group_sync
after insert or update of agency_id, user_id, site_id, role, role_key, expires_on or delete
on public.memberships
for each row execute function private.site_groups_on_membership();

create or replace function private.site_groups_on_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency uuid;
begin
  if new.active is distinct from old.active then
    begin
      for v_agency in select distinct m.agency_id from public.memberships m where m.user_id = new.id loop
        perform private.sync_site_groups_for_user(v_agency, new.id, auth.uid(), 'profile');
      end loop;
    exception when others then
      raise warning 'site staff group sync skipped (%): %', sqlstate, sqlerrm;
    end;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_site_group_sync on public.profiles;
create trigger profiles_site_group_sync
after update of active on public.profiles
for each row execute function private.site_groups_on_profile();

-- ----------------------------------------------------------------------------
-- 6. Data-layer gates (restrictive: they AND with every existing policy).
-- ----------------------------------------------------------------------------

-- Threads: a site group is visible only to its current members; clients can
-- create only direct threads (groups are created by the system).
drop policy if exists message_threads_site_group_gate on public.message_threads;
create policy message_threads_site_group_gate on public.message_threads
as restrictive for all to authenticated
using (
  kind <> 'site_group'
  or (site_id is not null and private.site_group_member(site_id, (select auth.uid())))
)
with check (kind = 'direct' and site_id is null);

-- Messages: read and post in a site group only while a member by the rule.
drop policy if exists messages_site_group_gate on public.messages;
create policy messages_site_group_gate on public.messages
as restrictive for all to authenticated
using (private.message_thread_gate(thread_id))
with check (private.message_thread_gate(thread_id));

-- Participants: group member lists are visible only to current members,
-- read/hide state likewise; nobody adds anyone to a site group by hand.
drop policy if exists message_participants_site_group_read on public.message_participants;
create policy message_participants_site_group_read on public.message_participants
as restrictive for select to authenticated
using (private.message_thread_gate(thread_id));

drop policy if exists message_participants_site_group_update on public.message_participants;
create policy message_participants_site_group_update on public.message_participants
as restrictive for update to authenticated
using (private.message_thread_gate(thread_id))
with check (private.message_thread_gate(thread_id));

drop policy if exists message_participants_site_group_managed on public.message_participants;
create policy message_participants_site_group_managed on public.message_participants
as restrictive for insert to authenticated
with check (not private.thread_is_site_group(thread_id));

-- ----------------------------------------------------------------------------
-- 7. T2: one RLS-checked call to start a direct conversation.
-- ----------------------------------------------------------------------------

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
  v_subject text := btrim(coalesce(p_subject, ''));
  v_body text := btrim(coalesce(p_body, ''));
begin
  if v_uid is null then
    raise exception 'Sign in to continue.';
  end if;
  if not private.can_use_messaging(p_agency_id) then
    raise exception 'You do not have permission to start conversations.';
  end if;

  select coalesce(array_agg(distinct r), '{}'::uuid[])
    into v_recipients
    from unnest(coalesce(p_recipient_ids, '{}'::uuid[])) as r
   where r is not null;
  if v_uid = any(v_recipients) then
    raise exception 'You are already part of the conversation.';
  end if;
  if cardinality(v_recipients) = 0 then
    raise exception 'Choose at least one staff member.';
  end if;
  if length(v_subject) > 120 then
    raise exception 'Subjects are limited to 120 characters.';
  end if;
  if v_body = '' then
    raise exception 'Write a message first.';
  end if;
  if length(v_body) > 4000 then
    raise exception 'Messages are limited to 4000 characters.';
  end if;

  -- No RETURNING: the caller is not a participant yet, so the SELECT policy
  -- could not see this row. message_threads_insert decides.
  begin
    insert into public.message_threads (id, agency_id, subject, individual_id, created_by)
    values (v_thread_id, p_agency_id, v_subject, p_individual_id, v_uid);
  exception
    when insufficient_privilege or foreign_key_violation then
      if p_individual_id is not null then
        raise exception 'You can only link a conversation to an Individual you support.';
      end if;
      raise exception 'You do not have permission to start conversations.';
  end;

  -- The creator's own row, then the recipients. message_participants_insert
  -- re-checks agency, messaging role and the creator-seeding rule per row.
  begin
    insert into public.message_participants (thread_id, agency_id, user_id, added_by, last_read_at)
    values (v_thread_id, p_agency_id, v_uid, null, now());

    insert into public.message_participants (thread_id, agency_id, user_id, added_by, last_read_at)
    select v_thread_id, p_agency_id, r, v_uid, null
      from unnest(v_recipients) as r;
  exception
    when insufficient_privilege or foreign_key_violation then
      raise exception 'Choose staff members in this agency who can use messaging.';
  end;

  -- clock_timestamp() keeps the first message strictly newer than the
  -- participants' added_at (transaction time), so recipients see it unread.
  insert into public.messages (thread_id, agency_id, sender_id, kind, body, created_at)
  values (v_thread_id, p_agency_id, v_uid, 'user', v_body, clock_timestamp());

  return v_thread_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. Grants.
-- ----------------------------------------------------------------------------

revoke all on function public.create_message_thread(uuid, uuid[], text, text, uuid) from public, anon;
grant execute on function public.create_message_thread(uuid, uuid[], text, text, uuid) to authenticated;

-- Policy helpers run in the caller's context.
revoke all on function private.site_group_member(uuid, uuid),
  private.thread_is_site_group(uuid),
  private.message_thread_gate(uuid) from public, anon;
grant execute on function private.site_group_member(uuid, uuid),
  private.thread_is_site_group(uuid),
  private.message_thread_gate(uuid) to authenticated;

-- Sync machinery: triggers, cron and migrations only.
revoke all on function private.site_group_cause(text, text),
  private.site_group_log(uuid, uuid, text, uuid, text, jsonb),
  private.ensure_site_group(uuid, uuid, text),
  private.sync_site_group_member(uuid, uuid, uuid, text),
  private.sync_site_group(uuid, uuid, text),
  private.sync_site_groups_for_user(uuid, uuid, uuid, text),
  private.sync_all_site_groups(text),
  private.site_groups_on_site(),
  private.site_groups_on_assignment(),
  private.site_groups_on_membership(),
  private.site_groups_on_profile() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 9. Backfill every existing site, then reconcile hourly for date-driven
--    changes (start dates arriving, end dates passing, access expiring).
-- ----------------------------------------------------------------------------

select private.sync_all_site_groups('backfill');

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('message-site-groups-sync', '7 * * * *',
      'select private.sync_all_site_groups(''scheduled_sync'')');
  end if;
end $$;

comment on function public.create_message_thread(uuid, uuid[], text, text, uuid) is
  'T2: start a direct conversation (thread + participants + first message) in one RLS-checked transaction. SECURITY INVOKER; refusals are plain sentences. Supersedes PR #416''s 20261207160000.';
comment on function private.site_group_member(uuid, uuid) is
  'D67: the one membership rule for a site''s staff group — current messaging-capable agency member whose home house is the site or who holds a current house-level assignment to it.';

commit;
