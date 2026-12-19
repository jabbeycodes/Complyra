-- ============================================================================
-- T261 (product call, Joshua 2026-12-13, on seeing the D53 closing export):
-- the payroll export's employee_id column carried internal UUIDs, but
-- Paycor / ADP / Gusto key on simple EMPLOYEE NUMBERS. Every staff member
-- now has one: a whole number, 100 and up, unique within the agency.
--
--   * public.hr_staff_employee_numbers: ONE row per staff member per agency
--     (unique agency + staff) holding employee_number (unique agency +
--     number, 100 .. 999,999,999). Same shape and rules as D53's
--     hr_staff_site_pay_rates: a payroll-input table keyed on the person,
--     FK to profiles, read by the payroll seats and the person themself.
--     The row is NOT cascaded from memberships: a person who leaves keeps
--     their number reserved, and comes back with the same one.
--   * private.hr_employee_number_ledger: every number ever given out in an
--     agency, and to whom. Numbers are never reused: a number once held by
--     one person can never be given to another (not by auto-assignment and
--     not by a manual edit), and the next automatic number is always past
--     the highest ever issued — the sequence only moves forward.
--   * Automatic assignment at the DATA layer: an AFTER INSERT trigger on
--     public.memberships (the one table every staff-creation path writes —
--     create-agency, invite / employee activation, admin tools, seed data)
--     assigns the next number. No client flow has to remember to do it.
--   * Backfill: existing staff get numbers per agency from 100, in
--     membership creation order (oldest first, id as the tiebreak).
--     Idempotent: only people with no number are assigned, so re-running
--     never renumbers anyone.
--   * Writes from the app go through two permission-checked RPCs only
--     (no insert / update / delete grants on the table):
--       - public.set_staff_employee_number: hub.manage_pay_settings (the
--         D53 pay-settings gate) edits a person's number.
--       - public.ensure_staff_employee_numbers: the payroll exporters
--         (hub.manage_pay_settings, hub.approve_payroll, or the HR role —
--         the same seats that read pay rates) assign a number at export
--         time to anyone who somehow has none, and persist it.
--   * Activity, server-fed like the D53 pay_rate_* entries: an edit writes
--     payroll.employee_number_changed (or _set when the person had none),
--     an export-time assignment writes payroll.employee_number_assigned,
--     naming the person and the change. Assignment at hire and the backfill
--     are not logged (they are the default, not a decision). payroll.* is
--     already in the workforce Activity slice.
--
-- The kiosk's hr_clock_credentials.employee_id_number (free text, exists
-- only for staff given a kiosk PIN) is a separate login credential and is
-- untouched.
--
-- Idempotent: if-not-exists / create-or-replace / drop-if-exists.
-- ============================================================================

begin;

create table if not exists public.hr_staff_employee_numbers (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  staff_id uuid not null references public.profiles (id) on delete cascade,
  employee_number integer not null,
  -- How the number arrived: backfill (this migration), hire (membership
  -- trigger), export (assigned at payroll export), edit (pay settings).
  assigned_via text not null default 'hire',
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint hr_staff_employee_numbers_one_per_staff unique (agency_id, staff_id),
  constraint hr_staff_employee_numbers_unique_number unique (agency_id, employee_number),
  constraint hr_staff_employee_numbers_range check (employee_number between 100 and 999999999),
  constraint hr_staff_employee_numbers_via check (assigned_via in ('backfill', 'hire', 'export', 'edit'))
);

comment on table public.hr_staff_employee_numbers is
  'T261: each staff member''s payroll employee number (100+, unique per agency, never reused). Written in the payroll export''s employee_id column.';

create index if not exists hr_staff_employee_numbers_staff_idx
  on public.hr_staff_employee_numbers (staff_id);

alter table public.hr_staff_employee_numbers enable row level security;
alter table public.hr_staff_employee_numbers force row level security;

-- Family-viewer accounts are refused on every RLS table: the restrictive
-- viewer_account_guard (20261206220000_family_viewer_access; new tables call
-- it in their own migration). pgTAP family_viewer_access.sql asserts it on
-- every table. Idempotent.
select private.apply_viewer_guard('public.hr_staff_employee_numbers');

-- Read-only to the app: every write goes through the RPCs below.
revoke all on public.hr_staff_employee_numbers from anon, authenticated;
grant select on public.hr_staff_employee_numbers to authenticated;

-- Read: the same seats as the D53 pay rates, plus the person's own number.
drop policy if exists hr_staff_employee_numbers_select on public.hr_staff_employee_numbers;
create policy hr_staff_employee_numbers_select on public.hr_staff_employee_numbers
for select to authenticated
using (
  (select private.has_agency(agency_id))
  and (
    staff_id = (select auth.uid())
    or (select private.has_permission(agency_id, 'hub.manage_pay_settings'))
    or (select private.has_permission(agency_id, 'hub.approve_payroll'))
    or (select private.role_key_in(agency_id, array['hr']))
  )
);

-- Every number ever issued, per agency. Private schema: no API exposure.
create table if not exists private.hr_employee_number_ledger (
  agency_id uuid not null references public.agencies (id) on delete cascade,
  employee_number integer not null,
  -- Plain uuid, no FK: the record of who held a number outlives the profile.
  staff_id uuid not null,
  issued_at timestamptz not null default now(),
  primary key (agency_id, employee_number)
);

revoke all on private.hr_employee_number_ledger from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- Assignment.
-- ----------------------------------------------------------------------------

create or replace function private.lock_employee_numbers(p_agency_id uuid)
returns void
language sql
set search_path = public
as $$
  select pg_advisory_xact_lock(hashtextextended('hr_employee_number:' || p_agency_id::text, 0));
$$;

revoke all on function private.lock_employee_numbers(uuid) from public, anon, authenticated;

-- The next number: one past the highest ever issued in the agency, from 100.
create or replace function private.next_employee_number(p_agency_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select greatest(
    99,
    coalesce((select max(l.employee_number) from private.hr_employee_number_ledger l
              where l.agency_id = p_agency_id), 99),
    coalesce((select max(e.employee_number) from public.hr_staff_employee_numbers e
              where e.agency_id = p_agency_id), 99)
  ) + 1;
$$;

revoke all on function private.next_employee_number(uuid) from public, anon, authenticated;

-- Returns the person's number, assigning the next one if they have none.
create or replace function private.assign_employee_number(
  p_agency_id uuid,
  p_staff_id uuid,
  p_via text
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_number integer;
begin
  perform private.lock_employee_numbers(p_agency_id);
  select e.employee_number into v_number
  from public.hr_staff_employee_numbers e
  where e.agency_id = p_agency_id and e.staff_id = p_staff_id;
  if v_number is not null then
    return v_number;
  end if;
  v_number := private.next_employee_number(p_agency_id);
  insert into public.hr_staff_employee_numbers (agency_id, staff_id, employee_number, assigned_via)
  values (p_agency_id, p_staff_id, v_number, p_via);
  return v_number;
end;
$$;

revoke all on function private.assign_employee_number(uuid, uuid, text) from public, anon, authenticated;

-- Numbers for everyone who has none, per agency in membership creation
-- order (oldest first). Never touches anyone who already has a number.
create or replace function private.backfill_employee_numbers()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_count integer := 0;
begin
  for r in
    select m.agency_id, m.user_id
    from public.memberships m
    where not exists (
      select 1 from public.hr_staff_employee_numbers e
      where e.agency_id = m.agency_id and e.staff_id = m.user_id
    )
    order by m.agency_id, m.created_at, m.id
  loop
    perform private.assign_employee_number(r.agency_id, r.user_id, 'backfill');
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function private.backfill_employee_numbers() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- Integrity: identity is fixed, numbers are never reused, attribution is
-- stamped by the server.
-- ----------------------------------------------------------------------------

create or replace function private.stamp_hr_staff_employee_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_holder uuid;
begin
  perform private.lock_employee_numbers(new.agency_id);
  if tg_op = 'UPDATE' then
    if new.agency_id is distinct from old.agency_id
       or new.staff_id is distinct from old.staff_id then
      raise exception 'An employee number belongs to one person. Change the number instead.'
        using errcode = '22023';
    end if;
    new.created_at := old.created_at;
  else
    new.created_at := now();
  end if;

  if new.employee_number is null or new.employee_number < 100 or new.employee_number > 999999999 then
    raise exception 'Employee numbers are whole numbers from 100 up.'
      using errcode = '23514';
  end if;

  if tg_op = 'INSERT' or new.employee_number is distinct from old.employee_number then
    select l.staff_id into v_holder
    from private.hr_employee_number_ledger l
    where l.agency_id = new.agency_id and l.employee_number = new.employee_number;
    if v_holder is null then
      select e.staff_id into v_holder
      from public.hr_staff_employee_numbers e
      where e.agency_id = new.agency_id and e.employee_number = new.employee_number
        and e.id <> new.id;
    end if;
    if v_holder is not null and v_holder <> new.staff_id then
      raise exception 'Employee number % is already taken in this agency. Numbers are never reused — choose a different number.',
        new.employee_number
        using errcode = '23505';
    end if;
  end if;

  -- The signed-in person when there is one (a membership created by the
  -- service role or a seed has no actor; never trust a client value).
  new.updated_by := case
    when exists (select 1 from public.profiles p where p.id = auth.uid()) then auth.uid()
    when tg_op = 'UPDATE' then old.updated_by
    else null
  end;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.stamp_hr_staff_employee_number() from public, anon, authenticated;

drop trigger if exists hr_staff_employee_numbers_stamp on public.hr_staff_employee_numbers;
create trigger hr_staff_employee_numbers_stamp
before insert or update on public.hr_staff_employee_numbers
for each row execute function private.stamp_hr_staff_employee_number();

-- Ledger + Activity. Runs after the row is written.
create or replace function private.record_hr_staff_employee_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff_name text;
  v_action text;
  v_detail text;
begin
  if tg_op = 'UPDATE' and new.employee_number = old.employee_number then
    return null;
  end if;

  insert into private.hr_employee_number_ledger (agency_id, employee_number, staff_id)
  values (new.agency_id, new.employee_number, new.staff_id)
  on conflict (agency_id, employee_number) do nothing;

  if tg_op = 'INSERT' and new.assigned_via not in ('export', 'edit') then
    return null;
  end if;

  select coalesce(nullif(btrim(p.full_name), ''), 'a staff member') into v_staff_name
  from public.profiles p where p.id = new.staff_id;
  v_staff_name := coalesce(v_staff_name, 'a staff member');

  if tg_op = 'UPDATE' then
    v_action := 'payroll.employee_number_changed';
    v_detail := format('Employee number for %s changed from %s to %s.',
      v_staff_name, old.employee_number, new.employee_number);
  elsif new.assigned_via = 'export' then
    v_action := 'payroll.employee_number_assigned';
    v_detail := format('Employee number %s assigned to %s at payroll export (they had none).',
      new.employee_number, v_staff_name);
  else
    v_action := 'payroll.employee_number_set';
    v_detail := format('Employee number for %s set to %s.', v_staff_name, new.employee_number);
  end if;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (
    new.agency_id,
    coalesce(auth.uid(), new.updated_by),
    v_action,
    'hr_staff_employee_number',
    new.id,
    v_detail,
    jsonb_build_object(
      'staff_id', new.staff_id,
      'previous_number', case when tg_op = 'UPDATE' then old.employee_number else null end,
      'employee_number', new.employee_number,
      'assigned_via', new.assigned_via
    )
  );
  return null;
end;
$$;

revoke all on function private.record_hr_staff_employee_number() from public, anon, authenticated;

drop trigger if exists hr_staff_employee_numbers_record on public.hr_staff_employee_numbers;
create trigger hr_staff_employee_numbers_record
after insert or update on public.hr_staff_employee_numbers
for each row execute function private.record_hr_staff_employee_number();

-- ----------------------------------------------------------------------------
-- Every new staff member gets a number, whichever path created them.
-- ----------------------------------------------------------------------------

create or replace function private.assign_employee_number_on_membership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.assign_employee_number(new.agency_id, new.user_id, 'hire');
  return null;
end;
$$;

revoke all on function private.assign_employee_number_on_membership() from public, anon, authenticated;

drop trigger if exists memberships_assign_employee_number on public.memberships;
create trigger memberships_assign_employee_number
after insert or update of agency_id, user_id on public.memberships
for each row execute function private.assign_employee_number_on_membership();

-- ----------------------------------------------------------------------------
-- App writes (permission-checked RPCs).
-- ----------------------------------------------------------------------------

-- Pay settings: set or change one person's number.
create or replace function public.set_staff_employee_number(
  p_agency_id uuid,
  p_staff_id uuid,
  p_employee_number integer
)
returns public.hr_staff_employee_numbers
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.hr_staff_employee_numbers;
begin
  if auth.uid() is null
     or not private.has_agency(p_agency_id)
     or not private.has_permission(p_agency_id, 'hub.manage_pay_settings') then
    raise exception 'You don''t have permission to change employee numbers.'
      using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.memberships m
    where m.agency_id = p_agency_id and m.user_id = p_staff_id
  ) then
    raise exception 'That person is not a member of this agency.'
      using errcode = '22023';
  end if;
  if p_employee_number is null or p_employee_number < 100 or p_employee_number > 999999999 then
    raise exception 'Employee numbers are whole numbers from 100 up.'
      using errcode = '23514';
  end if;

  perform private.lock_employee_numbers(p_agency_id);
  update public.hr_staff_employee_numbers e
     set employee_number = p_employee_number
   where e.agency_id = p_agency_id and e.staff_id = p_staff_id
  returning * into v_row;
  if v_row.id is null then
    insert into public.hr_staff_employee_numbers (agency_id, staff_id, employee_number, assigned_via)
    values (p_agency_id, p_staff_id, p_employee_number, 'edit')
    returning * into v_row;
  end if;
  return v_row;
end;
$$;

revoke all on function public.set_staff_employee_number(uuid, uuid, integer) from public, anon;
grant execute on function public.set_staff_employee_number(uuid, uuid, integer) to authenticated;

-- Payroll export: make sure each listed person has a number (assigning and
-- persisting the next one for anyone who has none), and return them.
create or replace function public.ensure_staff_employee_numbers(
  p_agency_id uuid,
  p_staff_ids uuid[]
)
returns table (staff_id uuid, employee_number integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  if auth.uid() is null
     or not private.has_agency(p_agency_id)
     or not (
       private.has_permission(p_agency_id, 'hub.manage_pay_settings')
       or private.has_permission(p_agency_id, 'hub.approve_payroll')
       or private.role_key_in(p_agency_id, array['hr'])
     ) then
    raise exception 'You don''t have permission to export payroll.'
      using errcode = '42501';
  end if;

  for r in
    select m.user_id
    from public.memberships m
    where m.agency_id = p_agency_id
      and m.user_id = any(coalesce(p_staff_ids, '{}'::uuid[]))
      and not exists (
        select 1 from public.hr_staff_employee_numbers e
        where e.agency_id = m.agency_id and e.staff_id = m.user_id
      )
    order by m.created_at, m.id
  loop
    perform private.assign_employee_number(p_agency_id, r.user_id, 'export');
  end loop;

  return query
    select e.staff_id, e.employee_number
    from public.hr_staff_employee_numbers e
    where e.agency_id = p_agency_id
      and e.staff_id = any(coalesce(p_staff_ids, '{}'::uuid[]))
    order by e.employee_number;
end;
$$;

revoke all on function public.ensure_staff_employee_numbers(uuid, uuid[]) from public, anon;
grant execute on function public.ensure_staff_employee_numbers(uuid, uuid[]) to authenticated;

-- ----------------------------------------------------------------------------
-- Backfill existing staff (idempotent).
-- ----------------------------------------------------------------------------

select private.backfill_employee_numbers();

-- ----------------------------------------------------------------------------
-- Guardrail: fail loudly if the table is missing, lacks forced RLS, or any
-- member was left without a number.
-- ----------------------------------------------------------------------------

do $$
begin
  if to_regclass('public.hr_staff_employee_numbers') is null then
    raise exception 'T261 migration guard: public.hr_staff_employee_numbers is missing';
  end if;
  if not (
    select c.relrowsecurity and c.relforcerowsecurity
    from pg_class c where c.oid = 'public.hr_staff_employee_numbers'::regclass
  ) then
    raise exception 'T261 migration guard: public.hr_staff_employee_numbers lacks forced row level security';
  end if;
  if exists (
    select 1 from public.memberships m
    where not exists (
      select 1 from public.hr_staff_employee_numbers e
      where e.agency_id = m.agency_id and e.staff_id = m.user_id
    )
  ) then
    raise exception 'T261 migration guard: a member was left without an employee number';
  end if;
end;
$$;

commit;
