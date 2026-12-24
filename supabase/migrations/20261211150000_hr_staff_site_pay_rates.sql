-- ============================================================================
-- D53 (founder decision, Joshua 2026-12-11): the payroll export carries a
-- PER-SITE PAY RATE on each row, so Paycor / ADP / Gusto can blend a
-- multi-site week from correct inputs. Complyrer still does NOT process
-- payroll (export-first: lock a period, export approved timecards as CSV).
--
-- Finding T198: there was no pay-rate field anywhere — not on the staff
-- record, not on staff_assignments, not on any timecard — so a DSP working
-- two homes at different rates could not be represented.
--
--   * public.hr_staff_site_pay_rates: ONE row per staff member per site
--     (unique agency + staff + site). The staff-per-site pair is the unit,
--     not a staff_assignments row: many DSPs work their membership home
--     with no staff_assignments row at all (20261031160000), and one person
--     can hold several individual-level assignment rows at the same site,
--     which would make "the rate at this site" ambiguous.
--   * hourly_rate numeric(12,4): money stored exactly (no float), up to 4
--     decimal places, must be more than 0 and less than 10,000. "No rate"
--     is the ABSENCE of a row, never a zero.
--   * No effective dating: the codebase has no effective-dated rate or price
--     pattern to follow, so the export applies the CURRENT rate to every
--     shift in the period (stated in the D53 report as a known limitation).
--   * Read: pay-settings managers (hub.manage_pay_settings), the payroll
--     exporters (hub.approve_payroll, and the HR role — the Payroll tab
--     admits HR by role), and the staff member's own rows.
--     Write: hub.manage_pay_settings only, the staff member must belong to
--     the agency, and the server stamps updated_by / updated_at.
--   * Activity: every set / change / removal writes an audit_events row
--     (payroll.pay_rate_set / payroll.pay_rate_changed /
--     payroll.pay_rate_removed) naming the person, the site and the old and
--     new rate. The payroll.* prefix is already in the workforce slice
--     (private.is_workforce_audit_action), so HR / activity.read readers
--     see it with no policy change.
--
-- No pay computation anywhere: no gross, no premium. The period lock, the
-- timecard approval / freeze and the exception gates are untouched.
--
-- Idempotent: if-not-exists / create-or-replace / drop-if-exists.
-- ============================================================================

begin;

create table if not exists public.hr_staff_site_pay_rates (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  staff_id uuid not null references public.profiles (id) on delete cascade,
  site_id uuid not null,
  hourly_rate numeric(12, 4) not null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint hr_staff_site_pay_rates_site_fk
    foreign key (site_id, agency_id) references public.sites (id, agency_id) on delete cascade,
  constraint hr_staff_site_pay_rates_one_per_site unique (agency_id, staff_id, site_id),
  constraint hr_staff_site_pay_rates_rate_range check (hourly_rate > 0 and hourly_rate < 10000)
);

comment on table public.hr_staff_site_pay_rates is
  'D53: a staff member''s hourly pay rate at one site. Input for the payroll export only; Complyrer computes no pay.';
comment on column public.hr_staff_site_pay_rates.hourly_rate is
  'Exact hourly rate (numeric, up to 4 decimals). No row = no rate on file (exported as an empty cell, never 0).';

create index if not exists hr_staff_site_pay_rates_staff_idx
  on public.hr_staff_site_pay_rates (staff_id);
create index if not exists hr_staff_site_pay_rates_site_idx
  on public.hr_staff_site_pay_rates (site_id);

alter table public.hr_staff_site_pay_rates enable row level security;
alter table public.hr_staff_site_pay_rates force row level security;

-- Family-viewer accounts are refused on every RLS table: the restrictive
-- viewer_account_guard (20261206220000_family_viewer_access; new tables call
-- it in their own migration). pgTAP family_viewer_access.sql asserts it on
-- every table. Idempotent.
select private.apply_viewer_guard('public.hr_staff_site_pay_rates');

revoke all on public.hr_staff_site_pay_rates from anon;
grant select, insert, update, delete on public.hr_staff_site_pay_rates to authenticated;

-- ----------------------------------------------------------------------------
-- Row policies.
-- ----------------------------------------------------------------------------

drop policy if exists hr_staff_site_pay_rates_select on public.hr_staff_site_pay_rates;
create policy hr_staff_site_pay_rates_select on public.hr_staff_site_pay_rates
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

drop policy if exists hr_staff_site_pay_rates_insert on public.hr_staff_site_pay_rates;
create policy hr_staff_site_pay_rates_insert on public.hr_staff_site_pay_rates
for insert to authenticated
with check (
  (select private.has_permission(agency_id, 'hub.manage_pay_settings'))
  and exists (
    select 1 from public.memberships m
    where m.agency_id = hr_staff_site_pay_rates.agency_id
      and m.user_id = hr_staff_site_pay_rates.staff_id
  )
);

drop policy if exists hr_staff_site_pay_rates_update on public.hr_staff_site_pay_rates;
create policy hr_staff_site_pay_rates_update on public.hr_staff_site_pay_rates
for update to authenticated
using ((select private.has_permission(agency_id, 'hub.manage_pay_settings')))
with check (
  (select private.has_permission(agency_id, 'hub.manage_pay_settings'))
  and exists (
    select 1 from public.memberships m
    where m.agency_id = hr_staff_site_pay_rates.agency_id
      and m.user_id = hr_staff_site_pay_rates.staff_id
  )
);

drop policy if exists hr_staff_site_pay_rates_delete on public.hr_staff_site_pay_rates;
create policy hr_staff_site_pay_rates_delete on public.hr_staff_site_pay_rates
for delete to authenticated
using ((select private.has_permission(agency_id, 'hub.manage_pay_settings')));

-- ----------------------------------------------------------------------------
-- Server-side attribution: who changed the rate and when is stamped here,
-- never trusted from the client. The row's identity (agency, person, site)
-- is fixed once created — a different person or site is a different rate.
-- ----------------------------------------------------------------------------

create or replace function private.stamp_hr_staff_site_pay_rate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.agency_id is distinct from old.agency_id
       or new.staff_id is distinct from old.staff_id
       or new.site_id is distinct from old.site_id then
      raise exception 'A pay rate belongs to one person at one site. Remove it and add a new one instead.'
        using errcode = '22023';
    end if;
    new.created_at := old.created_at;
  else
    new.created_at := now();
  end if;
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.stamp_hr_staff_site_pay_rate() from public, anon, authenticated;

drop trigger if exists hr_staff_site_pay_rates_stamp on public.hr_staff_site_pay_rates;
create trigger hr_staff_site_pay_rates_stamp
before insert or update on public.hr_staff_site_pay_rates
for each row execute function private.stamp_hr_staff_site_pay_rate();

-- ----------------------------------------------------------------------------
-- Activity log. Money is displayed with every stored digit (never
-- truncated): at least two decimals, trailing zeros past the cents trimmed.
-- ----------------------------------------------------------------------------

create or replace function private.format_pay_rate(p_rate numeric)
returns text
language sql
immutable
set search_path = public
as $$
  select '$' || case
    when scale(trim_scale(p_rate)) <= 2 then to_char(p_rate, 'FM999999990.00')
    else trim_scale(p_rate)::text
  end;
$$;

revoke all on function private.format_pay_rate(numeric) from public, anon;

create or replace function private.audit_hr_staff_site_pay_rate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.hr_staff_site_pay_rates%rowtype;
  v_staff_name text;
  v_site_name text;
  v_action text;
  v_detail text;
begin
  if tg_op = 'DELETE' then v_row := old; else v_row := new; end if;
  if tg_op = 'UPDATE' and new.hourly_rate = old.hourly_rate then
    return null;
  end if;

  select coalesce(nullif(btrim(p.full_name), ''), 'a staff member') into v_staff_name
  from public.profiles p where p.id = v_row.staff_id;
  select coalesce(nullif(btrim(s.name), ''), 'a site') into v_site_name
  from public.sites s where s.id = v_row.site_id;
  v_staff_name := coalesce(v_staff_name, 'a staff member');
  v_site_name := coalesce(v_site_name, 'a site');

  if tg_op = 'INSERT' then
    v_action := 'payroll.pay_rate_set';
    v_detail := format('Pay rate for %s at %s set to %s/hr.',
      v_staff_name, v_site_name, private.format_pay_rate(new.hourly_rate));
  elsif tg_op = 'UPDATE' then
    v_action := 'payroll.pay_rate_changed';
    v_detail := format('Pay rate for %s at %s changed from %s/hr to %s/hr.',
      v_staff_name, v_site_name,
      private.format_pay_rate(old.hourly_rate), private.format_pay_rate(new.hourly_rate));
  else
    v_action := 'payroll.pay_rate_removed';
    v_detail := format('Pay rate for %s at %s (%s/hr) removed. The payroll export leaves the rate blank for this site.',
      v_staff_name, v_site_name, private.format_pay_rate(old.hourly_rate));
  end if;

  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (
    v_row.agency_id,
    coalesce(auth.uid(), v_row.updated_by),
    v_action,
    'hr_staff_site_pay_rate',
    v_row.id,
    v_detail,
    jsonb_build_object(
      'staff_id', v_row.staff_id,
      'site_id', v_row.site_id,
      'previous_rate', case when tg_op = 'INSERT' then null else old.hourly_rate::text end,
      'rate', case when tg_op = 'DELETE' then null else new.hourly_rate::text end
    )
  );
  return null;
end;
$$;

revoke all on function private.audit_hr_staff_site_pay_rate() from public, anon, authenticated;

drop trigger if exists hr_staff_site_pay_rates_audit on public.hr_staff_site_pay_rates;
create trigger hr_staff_site_pay_rates_audit
after insert or update or delete on public.hr_staff_site_pay_rates
for each row execute function private.audit_hr_staff_site_pay_rate();

-- ----------------------------------------------------------------------------
-- Guardrail: fail loudly if the table is missing or lacks forced RLS.
-- ----------------------------------------------------------------------------

do $$
begin
  if to_regclass('public.hr_staff_site_pay_rates') is null then
    raise exception 'D53 migration guard: public.hr_staff_site_pay_rates is missing';
  end if;
  if not (
    select c.relrowsecurity and c.relforcerowsecurity
    from pg_class c where c.oid = 'public.hr_staff_site_pay_rates'::regclass
  ) then
    raise exception 'D53 migration guard: public.hr_staff_site_pay_rates lacks forced row level security';
  end if;
end;
$$;

commit;
