-- ============================================================================
-- D62 (founder ruling 2026-12-17, closes T17): Intake drafts.
--
-- Incomplete intake is an in-progress WORK-QUEUE state, never a live record.
-- Before this, Intake had one button ("Add Individual") behind a required-
-- field wall: a manager who had half the details either abandoned the form or
-- created a live Individual early — which then sat on rosters, counted in
-- compliance scores and denominators, and triggered obligations (renewals,
-- training checklists) for someone not yet admitted.
--
-- Approach (pre-admission census pattern; see the PR body for the research):
-- drafts live in their OWN table, public.intake_drafts, which no live-record
-- surface reads. Invisibility is therefore structural, not a filter every
-- roster / count / score query has to remember: nothing selects from
-- public.individuals and finds a draft, because a draft is not in it.
--
--   1. public.intake_drafts — RLS on, NO client policies, all table
--      privileges revoked from anon / authenticated. The only paths are the
--      security-definer RPCs below. Discarding DELETES the row (the partial
--      details are gone; the Activity entry keeps identifiers only).
--      Activating keeps a scrubbed row (fields emptied, status 'activated',
--      the new Individual's id) so the link is one-to-one and auditable.
--   2. Two grantable capabilities (platform principle: capabilities are
--      grantable, never role-locked):
--        intake.save_draft — save / resume / discard a draft
--        intake.activate   — create the live Individual from a completed intake
--      Defaults (seed refresh 20261218180100): administrator, program manager,
--      house manager, nurse — exactly the seats that already ran Intake.
--      Per-person grant / revoke through set_pipeline_permission_grant()
--      (roles.manage, logged). private.can_save_intake_draft() and
--      private.can_activate_intake() read the role default AND the grant.
--   3. RPCs: save_intake_draft(draft | null, fields, expected_updated_at) —
--      partial data allowed, no required-field wall (at least one detail;
--      dates must be real dates; a chosen site must be one the caller can
--      reach). Saving changes to an existing draft is optimistic-concurrency
--      checked: the caller passes the updated_at it loaded, and a save over a
--      newer save is refused (no silent overwrite). list_intake_drafts();
--      discard_intake_draft(draft).
--   4. Activation = the EXISTING create-Individual insert, carrying
--      individuals.intake_draft_id (unique). A BEFORE INSERT trigger locks the
--      draft row, refuses a missing / foreign / already-activated draft, a
--      draft at a site the caller cannot reach (same scope as save / list /
--      discard), an ungranted caller, or a STALE activation (the insert's
--      individuals.intake_draft_updated_at must equal the draft's current
--      updated_at, so nobody activates from an old copy and scrubs a newer
--      save), marks the draft activated and logs it — all inside
--      the insert's transaction. The unique column plus the row lock mean one
--      draft can never yield two Individuals.
--   5. individuals INSERT now also requires intake.activate (RESTRICTIVE
--      policy, so it ANDs with the existing individuals_write rule — it can
--      only narrow, never widen, who may create a live Individual).
--   6. Activity log (audit_events): intake_draft.created / .updated /
--      .discarded / .activated, each with the actor. Detail and metadata carry
--      identifiers only — never the prospective Individual's name or details.
--
-- private.has_permission() is deliberately NOT redefined (shared, hot,
-- hand-coordinated union — see 20261216120000 / 20261217100000).
-- Idempotent: create-or-replace functions, if-not-exists DDL, drop-if-exists
-- policies and triggers.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Who may save drafts / activate: the role default, or a per-person grant
--    (active grant, current membership) — the can_manage_staff_assignments()
--    shape.
-- ----------------------------------------------------------------------------

create or replace function private.has_intake_capability(p_agency_id uuid, p_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_key = any (array['intake.save_draft', 'intake.activate'])
    and (select private.has_agency(p_agency_id))
    and (
      (select private.has_permission(p_agency_id, p_key))
      or exists (
        select 1
        from public.hr_staff_permission_grants g
        join public.memberships m
          on m.user_id = g.staff_id
         and m.agency_id = g.agency_id
        where g.agency_id = p_agency_id
          and g.staff_id = auth.uid()
          and g.permission_key = p_key
          and g.revoked_at is null
          and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      )
    );
$$;
revoke all on function private.has_intake_capability(uuid, text) from public, anon, authenticated;

create or replace function private.can_save_intake_draft(p_agency_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select private.has_intake_capability(p_agency_id, 'intake.save_draft');
$$;
revoke all on function private.can_save_intake_draft(uuid) from public, anon, authenticated;

create or replace function private.can_activate_intake(p_agency_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select private.has_intake_capability(p_agency_id, 'intake.activate');
$$;
revoke all on function private.can_activate_intake(uuid) from public, anon;
-- The restrictive individuals INSERT policy evaluates it as the caller.
grant execute on function private.can_activate_intake(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 2. The draft store. Not an Individual: no roster, count, score or
--    obligation query reads this table.
-- ----------------------------------------------------------------------------

create table if not exists public.intake_drafts (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  site_id uuid references public.sites (id) on delete set null,
  fields jsonb not null default '{}'::jsonb,
  status text not null default 'draft',
  started_by uuid references public.profiles (id) on delete set null,
  started_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  activated_individual_id uuid,
  activated_by uuid references public.profiles (id) on delete set null,
  activated_at timestamptz,
  constraint intake_drafts_status_check check (status in ('draft', 'activated')),
  constraint intake_drafts_fields_object check (jsonb_typeof(fields) = 'object'),
  constraint intake_drafts_activation_shape check (
    (status = 'draft' and activated_individual_id is null and activated_at is null)
    or (status = 'activated' and activated_individual_id is not null and activated_at is not null)
  )
);
create index if not exists intake_drafts_agency_status_idx
  on public.intake_drafts (agency_id, status, updated_at desc);

alter table public.intake_drafts enable row level security;
-- No client policies and no table privileges: the RPCs are the only door.
revoke all on table public.intake_drafts from anon, authenticated;
-- Family-viewer accounts never reach a draft (the restrictive guard every RLS
-- table carries; family_viewer_access.sql checks it).
select private.apply_viewer_guard('public.intake_drafts');

-- ----------------------------------------------------------------------------
-- 3. The link from a live Individual to the draft it was activated from.
-- ----------------------------------------------------------------------------

alter table public.individuals
  add column if not exists intake_draft_id uuid references public.intake_drafts (id) on delete set null;
create unique index if not exists individuals_intake_draft_id_key
  on public.individuals (intake_draft_id) where intake_draft_id is not null;
-- The draft version (its updated_at) the activator was looking at. The
-- activation trigger refuses the insert unless it matches the draft's current
-- version; kept afterwards as provenance and never rewritten.
alter table public.individuals
  add column if not exists intake_draft_updated_at timestamptz;

-- ----------------------------------------------------------------------------
-- 4. Field normalisation and the JSON shape the client reads.
-- ----------------------------------------------------------------------------

create or replace function private.intake_draft_fields(p_fields jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v_out jsonb := '{}'::jsonb;
  v_key text;
  v_value text;
begin
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'Intake draft details must be an object.';
  end if;
  foreach v_key in array array['fullName', 'goesBy', 'dateOfBirth', 'dmhId', 'siteId', 'enrolledOn'] loop
    v_value := btrim(coalesce(p_fields ->> v_key, ''));
    if length(v_value) > 200 then
      raise exception 'Intake draft details are too long.';
    end if;
    v_out := v_out || jsonb_build_object(v_key, v_value);
  end loop;
  return v_out;
end;
$$;
revoke all on function private.intake_draft_fields(jsonb) from public, anon, authenticated;

create or replace function private.intake_draft_json(p_draft public.intake_drafts)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p_draft.id,
    'agency_id', p_draft.agency_id,
    'site_id', p_draft.site_id,
    'site_name', coalesce((select s.name from public.sites s where s.id = p_draft.site_id), ''),
    'fields', p_draft.fields,
    'status', p_draft.status,
    'started_by', p_draft.started_by,
    'started_by_name', coalesce((select p.full_name from public.profiles p where p.id = p_draft.started_by), ''),
    'started_at', p_draft.started_at,
    'updated_by', p_draft.updated_by,
    'updated_by_name', coalesce((select p.full_name from public.profiles p where p.id = p_draft.updated_by), ''),
    'updated_at', p_draft.updated_at
  );
$$;
revoke all on function private.intake_draft_json(public.intake_drafts) from public, anon, authenticated;

-- The caller's agency (one membership per user in this product).
create or replace function private.intake_caller_agency()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select m.agency_id
  from public.memberships m
  where m.user_id = auth.uid()
    and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
  limit 1;
$$;
revoke all on function private.intake_caller_agency() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. RPCs — the only draft paths.
-- ----------------------------------------------------------------------------

drop function if exists public.save_intake_draft(uuid, jsonb);
create or replace function public.save_intake_draft(
  p_draft_id uuid,
  p_fields jsonb,
  p_expected_updated_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency_id uuid := private.intake_caller_agency();
  v_fields jsonb;
  v_site_id uuid;
  v_row public.intake_drafts%rowtype;
  v_actor_name text;
  v_date date;
  v_key text;
begin
  if v_agency_id is null or not private.can_save_intake_draft(v_agency_id) then
    raise exception 'You do not have permission to save intake drafts.';
  end if;
  v_fields := private.intake_draft_fields(p_fields);
  if not exists (select 1 from jsonb_each_text(v_fields) e where e.value <> '') then
    raise exception 'Enter at least one detail before saving a draft.';
  end if;
  -- Partial is fine; wrong is not: a date that is there must be a real date.
  foreach v_key in array array['dateOfBirth', 'enrolledOn'] loop
    if v_fields ->> v_key <> '' then
      begin
        if v_fields ->> v_key !~ '^\d{4}-\d{2}-\d{2}$' then
          raise exception 'bad date';
        end if;
        v_date := (v_fields ->> v_key)::date;
      exception when others then
        raise exception 'Enter a valid date, or leave it blank for now.';
      end;
    end if;
  end loop;
  if v_fields ->> 'dateOfBirth' <> ''
     and (v_fields ->> 'dateOfBirth')::date > (now() at time zone 'America/Chicago')::date then
    raise exception 'Date of birth cannot be in the future.';
  end if;
  if v_fields ->> 'siteId' <> '' then
    begin
      v_site_id := (v_fields ->> 'siteId')::uuid;
    exception when others then
      raise exception 'Choose a program site you can add Individuals to.';
    end;
    if not exists (select 1 from public.sites s where s.id = v_site_id and s.agency_id = v_agency_id)
       or not private.can_read_site(v_agency_id, v_site_id) then
      raise exception 'Choose a program site you can add Individuals to.';
    end if;
  end if;

  select full_name into v_actor_name from public.profiles where id = auth.uid();

  if p_draft_id is null then
    insert into public.intake_drafts (agency_id, site_id, fields, started_by, updated_by)
    values (v_agency_id, v_site_id, v_fields, auth.uid(), auth.uid())
    returning * into v_row;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_agency_id, auth.uid(), 'intake_draft.created', 'intake_draft', v_row.id,
      format('%s started an intake draft.', coalesce(v_actor_name, 'A staff member')),
      jsonb_build_object('intake_draft_id', v_row.id, 'site_id', v_site_id));
  else
    select * into v_row
    from public.intake_drafts d
    where d.id = p_draft_id and d.agency_id = v_agency_id and d.status = 'draft'
      and (d.site_id is null or private.can_read_site(v_agency_id, d.site_id))
    for update;
    if v_row.id is null then
      raise exception 'That intake draft was not found. It may have been activated or discarded.';
    end if;
    -- Optimistic concurrency: only save over the version the caller loaded.
    if p_expected_updated_at is null or v_row.updated_at <> p_expected_updated_at then
      raise exception 'Someone else saved this intake draft after you opened it. Reopen it from Intake drafts to see the latest, then make your changes.';
    end if;
    update public.intake_drafts
    -- clock_timestamp(), not now(): two saves in one transaction must still
    -- get different versions.
    set fields = v_fields, site_id = v_site_id, updated_by = auth.uid(), updated_at = clock_timestamp()
    where id = v_row.id
    returning * into v_row;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
    values (v_agency_id, auth.uid(), 'intake_draft.updated', 'intake_draft', v_row.id,
      format('%s saved changes to an intake draft.', coalesce(v_actor_name, 'A staff member')),
      jsonb_build_object('intake_draft_id', v_row.id, 'site_id', v_site_id,
        'started_by', v_row.started_by));
  end if;
  return private.intake_draft_json(v_row);
end;
$$;
revoke all on function public.save_intake_draft(uuid, jsonb, timestamptz) from public, anon;
grant execute on function public.save_intake_draft(uuid, jsonb, timestamptz) to authenticated;

create or replace function public.list_intake_drafts()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency_id uuid := private.intake_caller_agency();
begin
  if v_agency_id is null
     or not (private.can_save_intake_draft(v_agency_id) or private.can_activate_intake(v_agency_id)) then
    raise exception 'You do not have permission to see intake drafts.';
  end if;
  return coalesce((
    select jsonb_agg(private.intake_draft_json(d) order by d.updated_at desc)
    from public.intake_drafts d
    where d.agency_id = v_agency_id
      and d.status = 'draft'
      and (d.site_id is null or private.can_read_site(v_agency_id, d.site_id))
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.list_intake_drafts() from public, anon;
grant execute on function public.list_intake_drafts() to authenticated;

create or replace function public.discard_intake_draft(p_draft_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency_id uuid := private.intake_caller_agency();
  v_row public.intake_drafts%rowtype;
  v_actor_name text;
begin
  if v_agency_id is null or not private.can_save_intake_draft(v_agency_id) then
    raise exception 'You do not have permission to discard intake drafts.';
  end if;
  select * into v_row
  from public.intake_drafts d
  where d.id = p_draft_id and d.agency_id = v_agency_id and d.status = 'draft'
    and (d.site_id is null or private.can_read_site(v_agency_id, d.site_id))
  for update;
  if v_row.id is null then
    raise exception 'That intake draft was not found. It may have been activated or discarded.';
  end if;
  delete from public.intake_drafts where id = v_row.id;
  select full_name into v_actor_name from public.profiles where id = auth.uid();
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_agency_id, auth.uid(), 'intake_draft.discarded', 'intake_draft', v_row.id,
    format('%s discarded an intake draft.', coalesce(v_actor_name, 'A staff member')),
    jsonb_build_object('intake_draft_id', v_row.id, 'site_id', v_row.site_id,
      'started_by', v_row.started_by, 'started_at', v_row.started_at));
end;
$$;
revoke all on function public.discard_intake_draft(uuid) from public, anon;
grant execute on function public.discard_intake_draft(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Activation: the create-Individual insert carries intake_draft_id; this
--    trigger runs in that insert's transaction.
-- ----------------------------------------------------------------------------

create or replace function private.individuals_intake_draft_activation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_draft public.intake_drafts%rowtype;
  v_actor_name text;
begin
  if tg_op = 'UPDATE' then
    -- The link is set once, at activation. Clearing it (the FK's
    -- on delete set null, e.g. an agency cascade) is allowed; pointing an
    -- existing Individual at a draft is not.
    if new.intake_draft_id is not null
       and new.intake_draft_id is distinct from old.intake_draft_id then
      raise exception 'An Individual''s intake draft link cannot be changed.';
    end if;
    if new.intake_draft_updated_at is not null
       and new.intake_draft_updated_at is distinct from old.intake_draft_updated_at then
      raise exception 'An Individual''s intake draft link cannot be changed.';
    end if;
    return new;
  end if;
  if new.intake_draft_id is null then
    return new;
  end if;
  select * into v_draft from public.intake_drafts where id = new.intake_draft_id for update;
  if v_draft.id is null or v_draft.agency_id <> new.agency_id then
    raise exception 'That intake draft was not found.';
  end if;
  -- Same reach as save / list / discard: a draft filed at a site the caller
  -- cannot read is not theirs to consume (and does not reveal itself).
  if auth.uid() is not null and v_draft.site_id is not null
     and not private.can_read_site(new.agency_id, v_draft.site_id) then
    raise exception 'That intake draft was not found.';
  end if;
  if v_draft.status <> 'draft' then
    raise exception 'That intake draft was already activated.';
  end if;
  if auth.uid() is not null and not private.can_activate_intake(new.agency_id) then
    raise exception 'You do not have permission to activate an Individual.';
  end if;
  -- Activate only from the version the activator was looking at: a newer
  -- save by someone else must not be scrubbed by an activation from an old
  -- copy.
  if auth.uid() is not null
     and new.intake_draft_updated_at is distinct from v_draft.updated_at then
    raise exception 'Someone else saved this intake draft after you opened it. Reopen it from Intake drafts to see the latest, then activate.';
  end if;
  update public.intake_drafts
  set status = 'activated',
      fields = '{}'::jsonb,
      activated_individual_id = new.id,
      activated_by = auth.uid(),
      activated_at = now(),
      updated_by = auth.uid(),
      updated_at = now()
  where id = v_draft.id;
  select full_name into v_actor_name from public.profiles where id = auth.uid();
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (new.agency_id, auth.uid(), 'intake_draft.activated', 'individual', new.id,
    format('%s activated an Individual from an intake draft.', coalesce(v_actor_name, 'A staff member')),
    jsonb_build_object('intake_draft_id', v_draft.id, 'site_id', new.site_id,
      'started_by', v_draft.started_by, 'started_at', v_draft.started_at));
  return new;
end;
$$;
revoke all on function private.individuals_intake_draft_activation() from public, anon, authenticated;

drop trigger if exists individuals_intake_draft_activation on public.individuals;
create trigger individuals_intake_draft_activation
before insert or update of intake_draft_id, intake_draft_updated_at on public.individuals
for each row execute function private.individuals_intake_draft_activation();

-- ----------------------------------------------------------------------------
-- 7. A live Individual is created only by an intake.activate holder.
--    RESTRICTIVE: ANDs with individuals_write; it can only narrow.
-- ----------------------------------------------------------------------------

drop policy if exists individuals_insert_intake_activate on public.individuals;
create policy individuals_insert_intake_activate on public.individuals
as restrictive for insert to authenticated
with check ((select private.can_activate_intake(agency_id)));

-- ----------------------------------------------------------------------------
-- 8. The per-person grant path carries the two intake keys. Bodies are the
--    20261218020000_d64_ripple_timeclock_permissions.sql definitions (latest
--    on main: PCSP pipeline + T425 + T454 + D64 payroll + D64 ripple time
--    clock keys) with the two intake keys added to each grantable-key list
--    (and their labels); nothing else changes. Any later migration that
--    re-creates these three functions must carry the intake keys.
-- ----------------------------------------------------------------------------

create or replace function private.pipeline_permission_label(p_key text)
returns text
language sql
immutable
as $$
  select case p_key
    when 'documents.upload' then 'Upload a PCSP'
    when 'documents.review' then 'Review PCSP proposals (Add / Decline)'
    when 'isp.configure' then 'Edit and publish ISP data'
    when 'hr.reveal_cover_sheet_values' then 'Reveal full cover sheet values (SSN, date of birth, license)'
    when 'members.manage_assignments' then 'Add or end staff house and person assignments'
    when 'payroll.create_period' then 'Create pay periods'
    when 'payroll.lock_period' then 'Lock pay periods'
    when 'payroll.reopen_period' then 'Reopen locked or exported pay periods'
    when 'payroll.export' then 'Export payroll'
    when 'hub.manage_pay_settings' then 'Edit pay settings and pay rates'
    when 'timeclock.manage_kiosk_credentials' then 'Pair house kiosks (kiosk tokens)'
    when 'timeclock.manage_remote_punch' then 'Turn phone clock-in on or off for homes'
    when 'intake.save_draft' then 'Save, resume and discard Intake drafts'
    when 'intake.activate' then 'Activate a completed intake as a live Individual'
    else p_key
  end;
$$;

create or replace function public.set_pipeline_permission_grant(
  p_staff_id uuid,
  p_permission_key text,
  p_granted boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency_id uuid;
  v_row public.hr_staff_permission_grants%rowtype;
  v_actor_name text;
  v_staff_name text;
begin
  if p_permission_key is null
     or p_permission_key <> all (array['documents.upload', 'documents.review', 'isp.configure',
       'hr.reveal_cover_sheet_values', 'members.manage_assignments',
       'payroll.create_period', 'payroll.lock_period', 'payroll.reopen_period',
       'payroll.export', 'hub.manage_pay_settings',
       'timeclock.manage_kiosk_credentials', 'timeclock.manage_remote_punch',
       'intake.save_draft', 'intake.activate']) then
    raise exception 'That permission cannot be granted here.';
  end if;

  select m.agency_id into v_agency_id
  from public.memberships m
  where m.user_id = p_staff_id
    and exists (
      select 1 from public.memberships c
      where c.user_id = auth.uid() and c.agency_id = m.agency_id
    )
  limit 1;
  if v_agency_id is null then
    raise exception 'Staff member not found in your agency.';
  end if;
  if not private.has_permission(v_agency_id, 'roles.manage') then
    raise exception 'Only an administrator can change access.';
  end if;

  select full_name into v_actor_name from public.profiles where id = auth.uid();
  select full_name into v_staff_name from public.profiles where id = p_staff_id;

  if coalesce(p_granted, false) then
    select * into v_row
    from public.hr_staff_permission_grants
    where agency_id = v_agency_id and staff_id = p_staff_id
      and permission_key = p_permission_key and revoked_at is null
    limit 1;
    if v_row.id is null then
      insert into public.hr_staff_permission_grants
        (agency_id, staff_id, permission_key, granted_by)
      values (v_agency_id, p_staff_id, p_permission_key, auth.uid())
      returning * into v_row;
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_agency_id, auth.uid(), 'access.permission_granted', 'profile', p_staff_id,
        format('%s granted %s the permission "%s".',
          coalesce(v_actor_name, 'An administrator'), coalesce(v_staff_name, 'a staff member'),
          private.pipeline_permission_label(p_permission_key)),
        jsonb_build_object('permission_key', p_permission_key, 'grant_id', v_row.id,
          'target_name', v_staff_name));
    end if;
  else
    update public.hr_staff_permission_grants
    set revoked_at = now(), revoked_by = auth.uid()
    where agency_id = v_agency_id and staff_id = p_staff_id
      and permission_key = p_permission_key and revoked_at is null
    returning * into v_row;
    if v_row.id is not null then
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_agency_id, auth.uid(), 'access.permission_revoked', 'profile', p_staff_id,
        format('%s revoked the permission "%s" from %s.',
          coalesce(v_actor_name, 'An administrator'),
          private.pipeline_permission_label(p_permission_key),
          coalesce(v_staff_name, 'a staff member')),
        jsonb_build_object('permission_key', p_permission_key, 'grant_id', v_row.id,
          'target_name', v_staff_name));
    end if;
  end if;

  return coalesce(to_jsonb(v_row), '{}'::jsonb);
end;
$$;

create or replace function public.list_pipeline_permission_grants()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency_id uuid;
begin
  select agency_id into v_agency_id from public.memberships where user_id = auth.uid() limit 1;
  if v_agency_id is null or not private.has_permission(v_agency_id, 'roles.manage') then
    raise exception 'Only an administrator can view access grants.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', g.id,
      'agency_id', g.agency_id,
      'staff_id', g.staff_id,
      'permission_key', g.permission_key,
      'granted_by', g.granted_by,
      'granted_by_name', coalesce(gp.full_name, ''),
      'granted_at', g.granted_at,
      'revoked_at', g.revoked_at,
      'revoked_by', g.revoked_by
    ) order by g.granted_at desc)
    from public.hr_staff_permission_grants g
    left join public.profiles gp on gp.id = g.granted_by
    where g.agency_id = v_agency_id
      and g.permission_key = any (array['documents.upload', 'documents.review', 'isp.configure',
        'hr.reveal_cover_sheet_values', 'members.manage_assignments',
        'payroll.create_period', 'payroll.lock_period', 'payroll.reopen_period',
        'payroll.export', 'hub.manage_pay_settings',
        'timeclock.manage_kiosk_credentials', 'timeclock.manage_remote_punch',
       'intake.save_draft', 'intake.activate'])
  ), '[]'::jsonb);
end;
$$;

-- No side door: an intake.* grant row is written ONLY by
-- set_pipeline_permission_grant() (roles.manage, logged). Restrictive, so the
-- holder's own SELECT of their grants still works.
drop policy if exists hr_staff_permission_grants_intake_insert on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_intake_insert on public.hr_staff_permission_grants
as restrictive for insert to authenticated
with check (permission_key <> all (array['intake.save_draft', 'intake.activate']));

drop policy if exists hr_staff_permission_grants_intake_update on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_intake_update on public.hr_staff_permission_grants
as restrictive for update to authenticated
using (permission_key <> all (array['intake.save_draft', 'intake.activate']))
with check (permission_key <> all (array['intake.save_draft', 'intake.activate']));

drop policy if exists hr_staff_permission_grants_intake_delete on public.hr_staff_permission_grants;
create policy hr_staff_permission_grants_intake_delete on public.hr_staff_permission_grants
as restrictive for delete to authenticated
using (permission_key <> all (array['intake.save_draft', 'intake.activate']));

commit;
