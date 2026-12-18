-- ============================================================================
-- D68 (Josh, 2026-12-18): "I don't want start dates or last dates anywhere"
-- (staff assignments). This overrides Therap parity for this feature: an
-- extra house / person assignment is ON or OFF.
--
-- The model after this migration:
--
--   * public.staff_assignments holds CURRENT assignments only. A row that
--     exists is on; there is no start day to wait for and no last day to run
--     out. Its starts_on / ends_on columns stay (every access check —
--     private.can_read_site, dsp_works_at_site, can_read_individual,
--     site_group_member, and their TS mirrors — still reads them, unchanged),
--     but they are now inert: a guard keeps starts_on at or before today and
--     ends_on always null.
--   * Turning an assignment OFF removes the row (remove_staff_assignment,
--     members.manage_assignments). An AFTER DELETE trigger copies the row into
--     public.staff_assignment_history first, so nothing is lost. The existing
--     D67 sync trigger (staff_assignments_site_group_sync) already fires on
--     DELETE, so house-group membership follows at once.
--   * Who added / removed it, and when, lives in the Activity log
--     (audit_events): staff_assignment.added / staff_assignment.removed, each
--     naming the actor. Older staff_assignment.ended entries stay as written.
--   * Any remaining path that END-DATES a row (account deletion's
--     prepare_account_deletion, which sets ends_on = today) now removes it:
--     an AFTER UPDATE trigger deletes a row whose ends_on is set, and the
--     delete is archived like any other removal.
--
-- Data migration (no data loss, Activity untouched):
--   * Ended rows (ends_on before today, Central) move to the history table
--     (reason 'migrated_ended', with their original dates) and leave
--     staff_assignments, so they grant nothing.
--   * Current rows stay current. A current row with a future last day keeps
--     running with no last day; a row with a future start (none on hosted
--     2026-12-18) is on from today.
--   * Duplicate current rows for the same staffer + house / person (none on
--     hosted 2026-12-18) collapse to the oldest; the rest move to history
--     ('migrated_duplicate'). Unique indexes then keep one row per target, so
--     a single remove always turns the assignment fully off.
--
-- Unchanged: grant gating (private.can_manage_staff_assignments, the
-- T451 / T478 per-person grant path), private.has_permission, every access
-- function, roster visibility rules (apart from dates going away), the
-- Individual "assign staff" insert path (assignments_write).
--
-- RPC shape: add_staff_assignment(user, site | individual) — no start date;
-- remove_staff_assignment(assignment) replaces end_staff_assignment(id, day).
-- The dated signatures are dropped so no caller can send a date.
--
-- Idempotent where it can be: create-if-not-exists / create-or-replace /
-- drop-if-exists; the data moves only touch rows that still need moving.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. History: where removed and migrated-ended assignments live.
-- ----------------------------------------------------------------------------

create table if not exists public.staff_assignment_history (
  -- The assignment's own id (one removal per assignment).
  id uuid primary key,
  agency_id uuid not null references public.agencies (id) on delete cascade,
  user_id uuid not null,
  individual_id uuid,
  site_id uuid,
  -- When the assignment was added (staff_assignments.created_at).
  added_at timestamptz,
  -- When it was turned off, and by whom (null = the system / a migration).
  removed_at timestamptz not null default now(),
  removed_by uuid,
  reason text not null
    check (reason in ('removed', 'ended', 'account_deleted', 'migrated_ended', 'migrated_duplicate')),
  -- The row's pre-D68 date values, kept verbatim so nothing is lost. Never
  -- read by an access rule and never shown as an assignment field.
  legacy_starts_on date,
  legacy_ends_on date
);

create index if not exists staff_assignment_history_user_idx
  on public.staff_assignment_history (agency_id, user_id, removed_at desc);

-- No client access at all: rows are written only by the security-definer
-- archive trigger, and the app shows assignment history from the Activity
-- log (who added / removed, when). RLS on with no policies = deny.
alter table public.staff_assignment_history enable row level security;
revoke all on public.staff_assignment_history from public, anon, authenticated;
-- Fail-closed family-viewer guard, like every RLS table (20261206220000).
select private.apply_viewer_guard('public.staff_assignment_history');

comment on table public.staff_assignment_history is
  'D68: staff assignments that were turned off (removed) or that had already ended when assignments became on/off. Written only by the staff_assignments delete trigger. Who / when also lives in the Activity log.';

-- ----------------------------------------------------------------------------
-- 2. Data migration.
-- ----------------------------------------------------------------------------

-- 2a. Ended rows → history, then out of staff_assignments.
insert into public.staff_assignment_history
  (id, agency_id, user_id, individual_id, site_id, added_at, removed_at, removed_by, reason,
   legacy_starts_on, legacy_ends_on)
select a.id, a.agency_id, a.user_id, a.individual_id, a.site_id, a.created_at,
       -- It stopped at the end of its last day (agency clock).
       ((a.ends_on + 1)::timestamp at time zone 'America/Chicago'),
       null, 'migrated_ended', a.starts_on, a.ends_on
from public.staff_assignments a
where a.ends_on is not null
  and a.ends_on < (now() at time zone 'America/Chicago')::date
on conflict (id) do nothing;

delete from public.staff_assignments a
where a.ends_on is not null
  and a.ends_on < (now() at time zone 'America/Chicago')::date;

-- 2b. Duplicate current rows → keep the oldest per staffer + target.
with ranked as (
  select a.*,
         row_number() over (
           partition by a.agency_id, a.user_id,
             case when a.individual_id is null then 'house' else 'person' end,
             coalesce(a.individual_id, a.site_id)
           order by a.created_at, a.id
         ) as rn
  from public.staff_assignments a
)
insert into public.staff_assignment_history
  (id, agency_id, user_id, individual_id, site_id, added_at, removed_at, removed_by, reason,
   legacy_starts_on, legacy_ends_on)
select r.id, r.agency_id, r.user_id, r.individual_id, r.site_id, r.created_at, now(), null,
       'migrated_duplicate', r.starts_on, r.ends_on
from ranked r
where r.rn > 1
on conflict (id) do nothing;

delete from public.staff_assignments a
using public.staff_assignment_history h
where h.id = a.id and h.reason = 'migrated_duplicate';

-- 2c. Current rows: no last day, no future start.
update public.staff_assignments
set ends_on = null
where ends_on is not null;

update public.staff_assignments
set starts_on = (now() at time zone 'America/Chicago')::date
where starts_on > (now() at time zone 'America/Chicago')::date;

-- ----------------------------------------------------------------------------
-- 3. One row per staffer + house / person.
-- ----------------------------------------------------------------------------

create unique index if not exists staff_assignments_one_house_per_user
  on public.staff_assignments (agency_id, user_id, site_id)
  where individual_id is null;

create unique index if not exists staff_assignments_one_person_per_user
  on public.staff_assignments (agency_id, user_id, individual_id)
  where individual_id is not null;

-- ----------------------------------------------------------------------------
-- 4. Guards that keep the model on/off.
-- ----------------------------------------------------------------------------

-- 4a. Inserts: no last day; a missing or future start becomes today (the
--     row is on from now). employee activation passes the hire date, which
--     may be later — the new hire's account stays inactive until activation,
--     and the assignment itself has no date.
create or replace function private.staff_assignment_on_off_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'America/Chicago')::date;
begin
  if new.ends_on is not null then
    raise exception 'Assignments have no last day. Remove the assignment instead.';
  end if;
  if new.starts_on is null or new.starts_on > v_today then
    new.starts_on := v_today;
  end if;
  return new;
end;
$$;

drop trigger if exists staff_assignments_on_off_guard on public.staff_assignments;
create trigger staff_assignments_on_off_guard
before insert on public.staff_assignments
for each row execute function private.staff_assignment_on_off_guard();

-- 4b. Every removal is archived before the row goes.
create or replace function private.staff_assignment_archive()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := nullif(current_setting('complyra.assignment_removal_reason', true), '');
begin
  insert into public.staff_assignment_history
    (id, agency_id, user_id, individual_id, site_id, added_at, removed_at, removed_by, reason,
     legacy_starts_on, legacy_ends_on)
  values (old.id, old.agency_id, old.user_id, old.individual_id, old.site_id, old.created_at, now(),
          auth.uid(), coalesce(v_reason, 'removed'), old.starts_on, old.ends_on)
  on conflict (id) do nothing;
  return old;
end;
$$;
revoke all on function private.staff_assignment_archive() from public, anon, authenticated;

drop trigger if exists staff_assignments_archive on public.staff_assignments;
create trigger staff_assignments_archive
after delete on public.staff_assignments
for each row execute function private.staff_assignment_archive();

-- 4c. End-dating is removal. A path that still sets ends_on (account
--     deletion) removes the row instead; the person ending their own rows is
--     account deletion, everything else is recorded as 'ended'.
create or replace function private.staff_assignment_end_is_removal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prior text := current_setting('complyra.assignment_removal_reason', true);
begin
  if coalesce(v_prior, '') = '' then
    perform set_config('complyra.assignment_removal_reason',
      case when auth.uid() is not null and auth.uid() = new.user_id then 'account_deleted' else 'ended' end,
      true);
  end if;
  delete from public.staff_assignments where id = new.id;
  perform set_config('complyra.assignment_removal_reason', coalesce(v_prior, ''), true);
  return null;
end;
$$;
revoke all on function private.staff_assignment_end_is_removal() from public, anon, authenticated;

drop trigger if exists staff_assignments_end_is_removal on public.staff_assignments;
create trigger staff_assignments_end_is_removal
after update of ends_on on public.staff_assignments
for each row
when (new.ends_on is not null)
execute function private.staff_assignment_end_is_removal();

-- ----------------------------------------------------------------------------
-- 5. One row as the app reads it — no dates. The Individual's name only for
--    a caller who may read that Individual's record.
-- ----------------------------------------------------------------------------

create or replace function private.staff_assignment_json(p_row public.staff_assignments)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p_row.id,
    'agency_id', p_row.agency_id,
    'user_id', p_row.user_id,
    'kind', case when p_row.individual_id is null then 'house' else 'person' end,
    'site_id', coalesce(p_row.site_id, i.site_id),
    'site_name', s.name,
    'individual_id', p_row.individual_id,
    'individual_name', case
      when p_row.individual_id is not null
       and (select private.can_read_individual(p_row.agency_id, p_row.individual_id))
      then i.full_name
    end,
    'created_at', p_row.created_at
  )
  from (select 1) one
  left join public.individuals i
    on i.id = p_row.individual_id and i.agency_id = p_row.agency_id
  left join public.sites s
    on s.id = coalesce(p_row.site_id, i.site_id) and s.agency_id = p_row.agency_id;
$$;
revoke all on function private.staff_assignment_json(public.staff_assignments) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. List one staffer's current assignments (newest first).
-- ----------------------------------------------------------------------------

create or replace function public.list_staff_assignments(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency_id uuid := private.staff_assignment_agency(p_user_id);
begin
  if v_agency_id is null then
    raise exception 'Staff member not found in your agency.';
  end if;
  if not private.can_manage_staff_assignments(v_agency_id) then
    raise exception 'You don''t have permission to manage assignments.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(private.staff_assignment_json(a) order by a.created_at desc, a.id)
    from public.staff_assignments a
    where a.agency_id = v_agency_id and a.user_id = p_user_id
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.list_staff_assignments(uuid) from public, anon;
grant execute on function public.list_staff_assignments(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 7. Picker options (T478 gate, unchanged): the agency's houses minus the
--    staffer's home and houses they hold; people minus those they hold.
-- ----------------------------------------------------------------------------

create or replace function public.list_staff_assignment_options(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_agency_id uuid := private.staff_assignment_agency(p_user_id);
  v_home uuid;
begin
  if v_agency_id is null then
    raise exception 'Staff member not found in your agency.';
  end if;
  if not private.can_manage_staff_assignments(v_agency_id) then
    raise exception 'You don''t have permission to manage assignments.' using errcode = '42501';
  end if;

  select m.site_id into v_home from public.memberships m
  where m.user_id = p_user_id and m.agency_id = v_agency_id limit 1;

  return jsonb_build_object(
    'houses', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name, s.id)
      from public.sites s
      where s.agency_id = v_agency_id
        and s.id is distinct from v_home
        and not exists (
          select 1 from public.staff_assignments a
          where a.agency_id = v_agency_id and a.user_id = p_user_id
            and a.individual_id is null and a.site_id = s.id
        )
    ), '[]'::jsonb),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'name', i.full_name, 'site_id', i.site_id, 'site_name', s.name
      ) order by i.full_name, i.id)
      from public.individuals i
      left join public.sites s on s.id = i.site_id and s.agency_id = i.agency_id
      where i.agency_id = v_agency_id
        and not exists (
          select 1 from public.staff_assignments a
          where a.agency_id = v_agency_id and a.user_id = p_user_id
            and a.individual_id = i.id
        )
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.list_staff_assignment_options(uuid) from public, anon;
grant execute on function public.list_staff_assignment_options(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 8. Add: turn one house or one person ON. No date.
-- ----------------------------------------------------------------------------

drop function if exists public.add_staff_assignment(uuid, uuid, uuid, date);

create or replace function public.add_staff_assignment(
  p_user_id uuid,
  p_site_id uuid default null,
  p_individual_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency_id uuid := private.staff_assignment_agency(p_user_id);
  v_home uuid;
  v_site public.sites;
  v_individual public.individuals;
  v_staff text;
  v_actor text;
  v_row public.staff_assignments;
begin
  if v_agency_id is null then
    raise exception 'Staff member not found in your agency.';
  end if;
  if not private.can_manage_staff_assignments(v_agency_id) then
    raise exception 'You don''t have permission to manage assignments.' using errcode = '42501';
  end if;
  if (p_site_id is null) = (p_individual_id is null) then
    raise exception 'Choose one house or one person.';
  end if;

  if p_site_id is not null then
    select * into v_site from public.sites where id = p_site_id and agency_id = v_agency_id;
    if v_site.id is null then
      raise exception 'House not found.';
    end if;
    select m.site_id into v_home from public.memberships m
    where m.user_id = p_user_id and m.agency_id = v_agency_id limit 1;
    if v_home = v_site.id then
      raise exception 'This house is already their home house.';
    end if;
    if exists (
      select 1 from public.staff_assignments a
      where a.agency_id = v_agency_id and a.user_id = p_user_id
        and a.individual_id is null and a.site_id = v_site.id
    ) then
      raise exception 'They already have this house.';
    end if;
  else
    select * into v_individual from public.individuals
    where id = p_individual_id and agency_id = v_agency_id;
    if v_individual.id is null then
      raise exception 'Person not found.';
    end if;
    if exists (
      select 1 from public.staff_assignments a
      where a.agency_id = v_agency_id and a.user_id = p_user_id
        and a.individual_id = v_individual.id
    ) then
      raise exception 'They already have this person.';
    end if;
    select * into v_site from public.sites where id = v_individual.site_id and agency_id = v_agency_id;
  end if;

  -- A person-level row also names the person's house, the same shape the
  -- Individual "assign staff" flow writes. starts_on is filled by the guard.
  insert into public.staff_assignments (agency_id, user_id, individual_id, site_id)
  values (v_agency_id, p_user_id, v_individual.id, v_site.id)
  returning * into v_row;

  select full_name into v_staff from public.profiles where id = p_user_id;
  select nullif(btrim(full_name), '') into v_actor from public.profiles where id = auth.uid();
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_agency_id, auth.uid(), 'staff_assignment.added', 'profile', p_user_id,
    case when v_individual.id is null then
      format('%s added house "%s" to %s''s assignments.',
        coalesce(v_actor, 'A staff manager'), coalesce(v_site.name, 'a house'), coalesce(v_staff, 'a staff member'))
    else
      format('%s added one person at house "%s" to %s''s assignments.',
        coalesce(v_actor, 'A staff manager'), coalesce(v_site.name, 'a house'), coalesce(v_staff, 'a staff member'))
    end,
    jsonb_build_object('assignment_id', v_row.id, 'user_id', p_user_id,
      'kind', case when v_individual.id is null then 'house' else 'person' end,
      'site_id', v_row.site_id, 'individual_id', v_row.individual_id));

  return private.staff_assignment_json(v_row);
end;
$$;
revoke all on function public.add_staff_assignment(uuid, uuid, uuid) from public, anon;
grant execute on function public.add_staff_assignment(uuid, uuid, uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 9. Remove: turn one assignment OFF. The row goes (archived by trigger);
--    the D67 sync trigger drops house-group membership in the same moment.
-- ----------------------------------------------------------------------------

drop function if exists public.end_staff_assignment(uuid, date);

create or replace function public.remove_staff_assignment(p_assignment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.staff_assignments;
  v_view jsonb;
  v_staff text;
  v_actor text;
begin
  select a.* into v_row from public.staff_assignments a
  where a.id = p_assignment_id
    and exists (select 1 from public.memberships c where c.user_id = auth.uid() and c.agency_id = a.agency_id);
  if v_row.id is null then
    raise exception 'Assignment not found.';
  end if;
  if not private.can_manage_staff_assignments(v_row.agency_id) then
    raise exception 'You don''t have permission to manage assignments.' using errcode = '42501';
  end if;

  v_view := private.staff_assignment_json(v_row);

  perform set_config('complyra.assignment_removal_reason', 'removed', true);
  delete from public.staff_assignments where id = v_row.id;
  perform set_config('complyra.assignment_removal_reason', '', true);

  select full_name into v_staff from public.profiles where id = v_row.user_id;
  select nullif(btrim(full_name), '') into v_actor from public.profiles where id = auth.uid();
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_row.agency_id, auth.uid(), 'staff_assignment.removed', 'profile', v_row.user_id,
    format('%s removed %s "%s" from %s''s assignments.',
      coalesce(v_actor, 'A staff manager'),
      case when v_row.individual_id is null then 'house' else 'one person at house' end,
      coalesce(v_view->>'site_name', 'a house'),
      coalesce(v_staff, 'a staff member')),
    jsonb_build_object('assignment_id', v_row.id, 'user_id', v_row.user_id,
      'kind', case when v_row.individual_id is null then 'house' else 'person' end,
      'site_id', v_row.site_id, 'individual_id', v_row.individual_id));

  return v_view;
end;
$$;
revoke all on function public.remove_staff_assignment(uuid) from public, anon;
grant execute on function public.remove_staff_assignment(uuid) to authenticated;

comment on function public.add_staff_assignment(uuid, uuid, uuid) is
  'D68: turn one house- or person-level staff assignment ON for a staffer (members.manage_assignments, role default or per-person grant). No dates. Never touches the membership home or other rows. Activity-logged (staff_assignment.added, names the actor).';
comment on function public.remove_staff_assignment(uuid) is
  'D68: turn one staff assignment OFF (members.manage_assignments). The row moves to staff_assignment_history; house-group membership follows via the D67 sync trigger. Activity-logged (staff_assignment.removed, names the actor).';
comment on function public.list_staff_assignment_options(uuid) is
  'T478 / D68: the houses and people a members.manage_assignments holder may assign one staffer to (agency-wide, minus the staffer''s home house and current assignments). Same gate as add_staff_assignment; read-only.';

commit;
