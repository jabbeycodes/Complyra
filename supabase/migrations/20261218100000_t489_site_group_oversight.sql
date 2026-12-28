-- ============================================================================
-- T489 (Abbey's D67 retest, 2026-12-17) — founder ruling: OVERSIGHT SCOPE
-- COUNTS AS SITE STAFF (D66 Therap parity + D67).
--
-- The defect: an agency-wide Program Manager who oversees the agency's
-- houses but has no home house had NO house group in her Messages inbox,
-- while the inbox copy promised "Your house group is set up for you and
-- includes everyone who works at that house." D67's rule
-- (private.site_group_member, 20261217220000) counted only the membership
-- HOME house and current house-level staff_assignments, so a seat whose tie
-- to a house is oversight alone was never a member.
--
-- The ruling: a PM/HM who oversees a program site belongs in that site's
-- group, the same way Therap caseload/oversight determines visibility.
--
-- What "oversees" means here — the EXISTING data-layer visibility rule, not
-- a new concept. private.can_read_site (the gate on house records) gives:
--   * program_manager: every site in their agency (role-wide oversight,
--     whether or not they also have a home house). Same as the app's
--     isAgencyWideViewer / canAccessSite.
--   * house_manager: their home house plus houses a current assignment
--     places them at — both already counted by D67, so no new branch.
-- So the rule gains ONE branch: a current, active, messaging-capable
-- program manager in the site's agency is a member of every site group in
-- that agency. Administrators / compliance admins / HR are NOT added (the
-- ruling names PM/HM oversight; the agency-wide leadership read role is a
-- separate question). Auditors stay out (no messages.use).
--
-- Synced at the data layer as oversight changes, with no new trigger:
--   * a role change to or from program manager, an expiry or agency move
--     fires memberships_site_group_sync → every site group in the agency;
--   * a new house fires sites_site_group_insert → every agency member,
--     so the PM joins the new house's group at creation;
--   * turning the account off fires profiles_site_group_sync;
--   * the hourly reconcile (message-site-groups-sync) catches date-driven
--     expiry and agency-role permission edits (messages.use).
-- READ / POST stays gated LIVE by private.site_group_member through the
-- existing restrictive policies, so losing oversight loses access at once.
--
-- Activity log: same as #484 — every join/leave is an audit_events row with
-- actor_id = the signed-in person whose change caused it, or NULL for the
-- system, metadata.actor = 'staff' | 'system'. A join by oversight carries
-- metadata.reason = 'oversight' and reads "(house oversight)". The backfill
-- below is attributed to the system with source 'oversight_backfill'.
--
-- Idempotent: create-or-replace only, and the backfill is a no-op on a
-- second run (sync only acts on a difference).
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Why a person belongs to a site's group: 'home' | 'assignment' |
--    'oversight', or NULL when they do not. The one rule, in one place;
--    site_group_member is a thin wrapper used by the RLS gates.
-- ----------------------------------------------------------------------------

create or replace function private.site_group_reason(p_site_id uuid, p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_site_id is null or p_user_id is null then null
    else (
      select case
        when m.site_id = s.id then 'home'
        when exists (
          select 1
          from public.staff_assignments a
          where a.agency_id = s.agency_id
            and a.user_id = p_user_id
            and a.individual_id is null
            and a.site_id = s.id
            and a.starts_on <= (now() at time zone 'America/Chicago')::date
            and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Chicago')::date)
        ) then 'assignment'
        -- T489: house oversight. A program manager oversees every site in
        -- their agency (mirrors private.can_read_site's role branch).
        when coalesce(m.role_key, m.role::text) = 'program_manager' then 'oversight'
        else null
      end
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
      limit 1
    )
  end;
$$;

create or replace function private.site_group_member(p_site_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select private.site_group_reason(p_site_id, p_user_id) is not null;
$$;

-- ----------------------------------------------------------------------------
-- 2. Activity-log wording: the 20261217220000 causes plus the backfill.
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
    when 'oversight_backfill' then ' when house oversight was added to house staff groups'
    else ''
  end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Per-person sync: the 20261217220000 body, with the join reason read
--    from the one rule (home / house assignment / house oversight).
-- ----------------------------------------------------------------------------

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
  v_reason text := private.site_group_reason(p_site_id, p_user_id);
  v_should boolean := v_reason is not null;
  v_thread public.message_threads;
  v_thread_id uuid;
  v_is boolean;
  v_fresh boolean;
  v_staff text;
  v_actor_name text;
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
    insert into public.message_participants (thread_id, agency_id, user_id, added_by, added_at, last_read_at)
    values (v_thread.id, v_thread.agency_id, p_user_id, null, now(), null)
    on conflict (thread_id, user_id) do nothing;

    if not v_fresh and p_source not in ('backfill', 'oversight_backfill') then
      insert into public.messages (thread_id, agency_id, sender_id, kind, body)
      values (v_thread.id, v_thread.agency_id, null, 'system',
        format('%s joined this house group.', v_staff));
    end if;

    perform private.site_group_log(v_thread.agency_id, p_actor, 'message_group.member_joined', v_thread.id,
      format('%s joined the staff group "%s" (%s)%s.',
        v_staff, v_thread.subject,
        case v_reason
          when 'home' then 'home house'
          when 'assignment' then 'house assignment'
          else 'house oversight'
        end,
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

-- ----------------------------------------------------------------------------
-- 4. Grants (same shape as 20261217220000).
-- ----------------------------------------------------------------------------

revoke all on function private.site_group_reason(uuid, uuid),
  private.site_group_member(uuid, uuid) from public, anon;
grant execute on function private.site_group_reason(uuid, uuid),
  private.site_group_member(uuid, uuid) to authenticated;

revoke all on function private.site_group_cause(text, text),
  private.sync_site_group_member(uuid, uuid, uuid, text) from public, anon, authenticated;

comment on function private.site_group_reason(uuid, uuid) is
  'D67 + T489: why a person belongs to a site''s staff group — ''home'' (membership home house), ''assignment'' (current house-level staff assignment) or ''oversight'' (program manager: oversees every site in the agency, as private.can_read_site) — or NULL. Requires a current, active, messaging-capable agency membership.';
comment on function private.site_group_member(uuid, uuid) is
  'D67 + T489: the one membership rule for a site''s staff group (home house, current house assignment, or house oversight). See private.site_group_reason.';

-- ----------------------------------------------------------------------------
-- 5. Backfill hosted: every existing program manager joins every house group
--    in their agency now (system-attributed, no in-thread notes).
-- ----------------------------------------------------------------------------

select private.sync_all_site_groups('oversight_backfill');

commit;
