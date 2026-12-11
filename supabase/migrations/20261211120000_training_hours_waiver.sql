-- ============================================================================
-- D41 (founder decision 2026-12-05): the in-ratio training-hours target is
-- agency-configurable (training.in_ratio_min_hours / _min_hm_hours, defaults
-- 20 / 8, HM hours part of the total — already in 20261206150000), and when a
-- staff member falls short a House Manager or RN can WAIVE the shortfall for
-- a period with a recorded reason. Until now no waiver existed anywhere.
--
--   * public.training_hours_waivers: one row per waiver. Read with the same
--     scope as the other training tables (own rows, hr.view_staff, the
--     training roster roles incl. nurse) plus training.waive_hours holders.
--     NO insert / update / delete policies: rows are written only by the two
--     RPCs below, and a guard trigger keeps every column frozen except the
--     one-way revocation stamp.
--   * public.waive_training_hours(user, start, end, reason):
--     training.waive_hours read live (private.has_permission — House Manager
--     and RN by default, administrator through ALL; seeded by
--     20261211120100), never your own hours, the staff member in scope
--     (agency-wide roles, or a shared active site — the training roster
--     rule), a required reason, a valid period (end >= start, at most 366
--     days), no overlapping active waiver, and hours that are actually short
--     today. The shortfall and the minimums are snapshotted on the row and a
--     training.hours_waived Activity entry is written.
--   * public.revoke_training_hours_waiver(id, reason): same capability and
--     scope, reason required, one-way; writes training.hours_waiver_revoked.
--   * private.training_hours_of(): the hours the gate counts (one place).
--   * private.med_admin_cleared(): the 20261206150000 body with its hours
--     test met by private.training_hours_waived() — ONLY the hours: lines,
--     overdue items and both signatures still gate.
--
-- Idempotent: if-not-exists / create-or-replace / drop-if-exists.
-- ============================================================================

begin;

create table if not exists public.training_hours_waivers (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  reason text not null check (length(btrim(reason)) > 0),
  hours_total_at_waiver numeric not null default 0,
  hours_with_hm_at_waiver numeric not null default 0,
  min_hours_at_waiver numeric not null default 0,
  min_hm_hours_at_waiver numeric not null default 0,
  waived_by uuid not null references public.profiles (id),
  waived_by_name text not null default '',
  waived_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references public.profiles (id),
  revoked_by_name text,
  revoke_reason text,
  check (period_end >= period_start),
  check (period_end - period_start < 366),
  check (
    (revoked_at is null and revoked_by is null and revoke_reason is null)
    or (revoked_at is not null and revoked_by is not null
        and length(btrim(coalesce(revoke_reason, ''))) > 0)
  )
);

create index if not exists training_hours_waivers_user_idx
  on public.training_hours_waivers (agency_id, user_id);

alter table public.training_hours_waivers enable row level security;
alter table public.training_hours_waivers force row level security;

-- Family-viewer accounts are refused on every RLS table: the restrictive
-- viewer_account_guard (20261206220000_family_viewer_access; new tables call
-- it in their own migration). pgTAP family_viewer_access.sql asserts it on
-- every table. Idempotent.
select private.apply_viewer_guard('public.training_hours_waivers');

drop policy if exists training_hours_waivers_select on public.training_hours_waivers;
create policy training_hours_waivers_select on public.training_hours_waivers
for select to authenticated
using (
  user_id = (select auth.uid())
  or (select private.has_permission(agency_id, 'hr.view_staff'))
  or (select private.has_permission(agency_id, 'training.waive_hours'))
  or (select private.role_key_in(agency_id, '{compliance_admin,degreed_professional_manager,nurse,program_manager,house_manager}'))
);
-- Written only by public.waive_training_hours() / revoke_training_hours_waiver().
revoke insert, update, delete on public.training_hours_waivers from anon, authenticated;
grant select on public.training_hours_waivers to authenticated;

-- Frozen rows: only the one-way revocation stamp may change.
create or replace function private.training_hours_waivers_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.id <> old.id or new.agency_id <> old.agency_id or new.user_id <> old.user_id
     or new.period_start <> old.period_start or new.period_end <> old.period_end
     or new.reason <> old.reason
     or new.hours_total_at_waiver <> old.hours_total_at_waiver
     or new.hours_with_hm_at_waiver <> old.hours_with_hm_at_waiver
     or new.min_hours_at_waiver <> old.min_hours_at_waiver
     or new.min_hm_hours_at_waiver <> old.min_hm_hours_at_waiver
     or new.waived_by <> old.waived_by or new.waived_by_name <> old.waived_by_name
     or new.waived_at <> old.waived_at then
    raise exception 'A training-hours waiver cannot be edited — revoke it and record a new one.';
  end if;
  if old.revoked_at is not null then
    raise exception 'This waiver is already revoked.';
  end if;
  return new;
end;
$$;
revoke all on function private.training_hours_waivers_guard() from public, anon, authenticated;

drop trigger if exists training_hours_waivers_guard on public.training_hours_waivers;
create trigger training_hours_waivers_guard
before update on public.training_hours_waivers
for each row execute function private.training_hours_waivers_guard();

-- ---------------------------------------------------------------------------
-- The hours the in-ratio gate counts: initialed, non-N/A line hours plus
-- non-voided session hours (HM hours capped at the session length). Same
-- computation as 20261206150000's med_admin_cleared, now in one place.
-- ---------------------------------------------------------------------------
create or replace function private.training_hours_of(p_agency_id uuid, p_user_id uuid)
returns table (total numeric, with_hm numeric)
language sql
stable
security definer
set search_path = public
as $$
  with reqs as (
    select r.id,
      case
        when r.status = 'waived_na' then 'waived_na'
        when exists (select 1 from public.training_signoffs s where s.requirement_id = r.id and s.na) then 'waived_na'
        when private.training_line_initialed(r.id) then 'complete'
        else 'open'
      end as resolved_status
    from public.training_requirements r
    where r.agency_id = p_agency_id and r.user_id = p_user_id
  ),
  line_hours as (
    select coalesce(sum(greatest(s.hours_total, 0)), 0) as total,
           coalesce(sum(greatest(s.hours_with_hm, 0)), 0) as with_hm
    from reqs q
    join public.training_signoffs s on s.requirement_id = q.id
    where not s.na
      and q.resolved_status = 'complete'
  ),
  session_hours as (
    select coalesce(sum(greatest(t.hours, 0)), 0) as total,
           coalesce(sum(greatest(least(t.hours_with_hm, t.hours), 0)), 0) as with_hm
    from public.training_sessions t
    where t.agency_id = p_agency_id and t.user_id = p_user_id and t.voided_at is null
  )
  select (select total from line_hours) + (select total from session_hours),
         (select with_hm from line_hours) + (select with_hm from session_hours);
$$;
revoke all on function private.training_hours_of(uuid, uuid) from public, anon;
grant execute on function private.training_hours_of(uuid, uuid) to authenticated;

-- A waiver in force on the agency's (Central) today.
create or replace function private.training_hours_waived(p_agency_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.training_hours_waivers w
    where w.agency_id = p_agency_id
      and w.user_id = p_user_id
      and w.revoked_at is null
      and w.period_start <= (now() at time zone 'America/Chicago')::date
      and w.period_end >= (now() at time zone 'America/Chicago')::date
  );
$$;
revoke all on function private.training_hours_waived(uuid, uuid) from public, anon;
grant execute on function private.training_hours_waived(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Medication-administration clearance: 20261206150000's body; the hours are
-- read from private.training_hours_of() and a waiver in force meets them.
-- ---------------------------------------------------------------------------
create or replace function private.med_admin_cleared(p_agency_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with reqs as (
    select r.id, r.site_id,
      case
        when r.status = 'waived_na' then 'waived_na'
        when exists (select 1 from public.training_signoffs s where s.requirement_id = r.id and s.na) then 'waived_na'
        when private.training_line_initialed(r.id) then 'complete'
        when r.status = 'overdue' or r.due_on < (now() at time zone 'America/Chicago')::date then 'overdue'
        else 'pending'
      end as resolved_status
    from public.training_requirements r
    where r.agency_id = p_agency_id and r.user_id = p_user_id
  ),
  hours as (
    select total, with_hm from private.training_hours_of(p_agency_id, p_user_id)
  ),
  minimums as (
    select coalesce(private.rule_number(p_agency_id, null, 'training.in_ratio_min_hours'), 20) as total,
           coalesce(private.rule_number(p_agency_id, null, 'training.in_ratio_min_hm_hours'), 8) as with_hm
  ),
  sites as (select distinct site_id from reqs where site_id is not null)
  select
    (select count(*) from reqs) > 0
    and (
      (
        (select total from hours) >= (select total from minimums)
        and (select with_hm from hours)
            >= least((select with_hm from minimums), (select total from minimums))
      )
      -- D41: a waiver in force meets the hours requirement (only the hours).
      or private.training_hours_waived(p_agency_id, p_user_id)
    )
    and not exists (select 1 from reqs where resolved_status = 'overdue')
    and not exists (
      select 1 from reqs
      where resolved_status not in ('complete', 'waived_na', 'overdue')
    )
    and exists (select 1 from sites)
    and not exists (
      select 1 from sites st
      where not exists (
        select 1 from public.training_countersignatures c
        where c.agency_id = p_agency_id
          and c.user_id = p_user_id
          and c.site_id = st.site_id
          and c.staff_signed_at is not null
          and c.hm_signed_at is not null
      )
    );
$$;

grant execute on function private.med_admin_cleared(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Scope: the waiver-holder may act on this staff member (agency-wide roles,
-- or a shared active site — the trainingRosterEntries rule).
-- ---------------------------------------------------------------------------
create or replace function private.training_waiver_in_scope(p_agency_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select private.role_key_in(p_agency_id, '{administrator,compliance_admin,program_manager,hr}')
      or private.share_active_site(p_agency_id, auth.uid(), p_user_id);
$$;
revoke all on function private.training_waiver_in_scope(uuid, uuid) from public, anon;
grant execute on function private.training_waiver_in_scope(uuid, uuid) to authenticated;

create or replace function public.waive_training_hours(
  p_user_id uuid,
  p_period_start date,
  p_period_end date,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agency uuid;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_total numeric;
  v_with_hm numeric;
  v_min_total numeric;
  v_min_hm numeric;
  v_actor text;
  v_staff text;
  v_row public.training_hours_waivers;
begin
  -- The staff member's agency, among the caller's agencies where the caller
  -- holds the capability.
  select m.agency_id into v_agency
  from public.memberships m
  where m.user_id = p_user_id
    and (m.expires_on is null or m.expires_on >= v_today)
    and private.has_agency(m.agency_id)
  order by private.has_permission(m.agency_id, 'training.waive_hours') desc, m.agency_id
  limit 1;
  if v_agency is null then
    raise exception 'Staff member not found.';
  end if;
  if not private.has_permission(v_agency, 'training.waive_hours') then
    raise exception 'Only a House Manager or RN can waive a training-hours shortfall.';
  end if;
  if auth.uid() = p_user_id then
    raise exception 'You can''t waive your own training hours.';
  end if;
  if not private.training_waiver_in_scope(v_agency, p_user_id) then
    raise exception 'This staff member is not in your scope.';
  end if;
  if v_reason = '' then
    raise exception 'Give a reason for waiving the training-hours shortfall.';
  end if;
  if p_period_start is null or p_period_end is null then
    raise exception 'Choose the first and last day the waiver covers.';
  end if;
  if p_period_end < p_period_start then
    raise exception 'The waiver cannot end before it starts.';
  end if;
  if p_period_end - p_period_start >= 366 then
    raise exception 'A waiver covers at most 366 days.';
  end if;

  -- Serialize waivers for one staff member so the overlap check holds.
  perform pg_advisory_xact_lock(hashtextextended('training_hours_waiver:' || v_agency::text || ':' || p_user_id::text, 0));
  if exists (
    select 1 from public.training_hours_waivers w
    where w.agency_id = v_agency and w.user_id = p_user_id and w.revoked_at is null
      and w.period_start <= p_period_end and p_period_start <= w.period_end
  ) then
    raise exception 'An active waiver already covers part of that period — revoke it first.';
  end if;

  select h.total, h.with_hm into v_total, v_with_hm
  from private.training_hours_of(v_agency, p_user_id) h;
  v_min_total := coalesce(private.rule_number(v_agency, null, 'training.in_ratio_min_hours'), 20);
  v_min_hm := least(coalesce(private.rule_number(v_agency, null, 'training.in_ratio_min_hm_hours'), 8), v_min_total);
  if v_total >= v_min_total and v_with_hm >= v_min_hm then
    raise exception 'These training hours are not short — there is nothing to waive.';
  end if;

  select full_name into v_actor from public.profiles where id = auth.uid();
  select full_name into v_staff from public.profiles where id = p_user_id;

  insert into public.training_hours_waivers (
    agency_id, user_id, period_start, period_end, reason,
    hours_total_at_waiver, hours_with_hm_at_waiver, min_hours_at_waiver, min_hm_hours_at_waiver,
    waived_by, waived_by_name
  ) values (
    v_agency, p_user_id, p_period_start, p_period_end, v_reason,
    v_total, v_with_hm, v_min_total, v_min_hm,
    auth.uid(), coalesce(nullif(v_actor, ''), 'House Manager')
  )
  returning * into v_row;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (
    v_agency, auth.uid(), 'training.hours_waived', 'training_hours_waiver', v_row.id,
    format('Training-hours shortfall waived for %s (%s of %s hours, %s of %s with the House Manager) for %s to %s: %s',
      coalesce(v_staff, 'a staff member'),
      to_char(v_total, 'FM999990.0'), v_min_total::text,
      to_char(v_with_hm, 'FM999990.0'), v_min_hm::text,
      p_period_start, p_period_end, v_reason),
    jsonb_build_object('user_id', p_user_id, 'reason', v_reason,
                       'period_start', p_period_start, 'period_end', p_period_end,
                       'hours_total', v_total, 'hours_with_hm', v_with_hm,
                       'min_hours', v_min_total, 'min_hm_hours', v_min_hm)
  );
  return to_jsonb(v_row);
end;
$$;

revoke all on function public.waive_training_hours(uuid, date, date, text) from public, anon;
grant execute on function public.waive_training_hours(uuid, date, date, text) to authenticated;

create or replace function public.revoke_training_hours_waiver(
  p_waiver_id uuid,
  p_reason text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.training_hours_waivers;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_actor text;
  v_staff text;
begin
  select w.* into v_row
  from public.training_hours_waivers w
  where w.id = p_waiver_id and private.has_agency(w.agency_id)
  for update;
  if v_row.id is null then
    raise exception 'Training-hours waiver not found.';
  end if;
  if not private.has_permission(v_row.agency_id, 'training.waive_hours') then
    raise exception 'Only a House Manager or RN can revoke a training-hours waiver.';
  end if;
  if not private.training_waiver_in_scope(v_row.agency_id, v_row.user_id) then
    raise exception 'This staff member is not in your scope.';
  end if;
  if v_row.revoked_at is not null then
    raise exception 'This waiver is already revoked.';
  end if;
  if v_reason = '' then
    raise exception 'Give a reason for revoking this waiver.';
  end if;

  select full_name into v_actor from public.profiles where id = auth.uid();
  select full_name into v_staff from public.profiles where id = v_row.user_id;
  update public.training_hours_waivers
     set revoked_at = now(),
         revoked_by = auth.uid(),
         revoked_by_name = coalesce(nullif(v_actor, ''), 'House Manager'),
         revoke_reason = v_reason
   where id = v_row.id;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (
    v_row.agency_id, auth.uid(), 'training.hours_waiver_revoked', 'training_hours_waiver', v_row.id,
    format('Training-hours waiver for %s (%s to %s) revoked: %s',
      coalesce(v_staff, 'a staff member'), v_row.period_start, v_row.period_end, v_reason),
    jsonb_build_object('user_id', v_row.user_id, 'reason', v_reason,
                       'period_start', v_row.period_start, 'period_end', v_row.period_end)
  );
end;
$$;

revoke all on function public.revoke_training_hours_waiver(uuid, text) from public, anon;
grant execute on function public.revoke_training_hours_waiver(uuid, text) to authenticated;

commit;
