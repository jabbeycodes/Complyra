-- Supply: a medication count can be marked UNKNOWN (live-site finding,
-- 2026-12-25). The count form only took a number, so a bottle nobody could
-- count kept its last figure and the forecast called it stocked, with a
-- run-out date.
--
-- The mark sits on public.medications and not in medication_deliveries:
-- every row there is a real count that other code (the expected-count RPC,
-- the countdown) reads as a baseline, so a row without a number would have to
-- be special-cased everywhere.
--
--   * mark_medication_count_unknown() is the only way to set it: same roles
--     as recording a count, a reason is required, and it is audited.
--   * A trigger clears it when a count lands in medication_deliveries, so
--     every way of recording a count clears it, now and later.
--   * A completed controlled shift count clears it too. When that count matches
--     it adds no medication_deliveries row, so it needs its own trigger.
--   * A signed-in client cannot set or clear the columns directly.
--
-- record_medication_delivery is unchanged on purpose: it still checks a new
-- count against the last known figure, so marking a count unknown cannot be
-- used to skip explaining missing pills. Dose recording is not touched.

begin;

alter table public.medications
  add column if not exists count_unknown_at timestamptz,
  add column if not exists count_unknown_by uuid references public.profiles (id) on delete set null,
  add column if not exists count_unknown_reason text;

alter table public.medications drop constraint if exists medications_count_unknown_complete;
alter table public.medications add constraint medications_count_unknown_complete
  check ((count_unknown_at is null) = (count_unknown_reason is null));

comment on column public.medications.count_unknown_at is
  'When staff marked the count unknown. Null once a later count is recorded.';

create or replace function public.mark_medication_count_unknown(p_medication_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  m public.medications%rowtype;
  why text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into m from public.medications where id = p_medication_id for update;
  if m.id is null or not private.can_read_individual(m.agency_id, m.individual_id)
    or not private.role_key_in(m.agency_id, array['administrator','house_manager','program_manager','nurse']) then
    raise exception 'Medication not found or count access denied.';
  end if;
  if why is null then
    raise exception 'Say why the count is unknown.';
  end if;
  update public.medications
    set count_unknown_at = now(), count_unknown_by = auth.uid(), count_unknown_reason = why
    where id = m.id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
    values (m.agency_id, auth.uid(), 'medication.count_unknown', 'medication', m.id,
            'Marked the count unknown: ' || why);
end;
$$;
revoke all on function public.mark_medication_count_unknown(uuid, text) from public, anon;
grant execute on function public.mark_medication_count_unknown(uuid, text) to authenticated;

-- A count taken before the mark (entered late) does not answer it.
create or replace function private.clear_medication_count_unknown()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.medications
    set count_unknown_at = null, count_unknown_by = null, count_unknown_reason = null
    where id = new.medication_id and count_unknown_at <= new.created_at;
  return null;
end;
$$;
revoke all on function private.clear_medication_count_unknown() from public, anon, authenticated;

drop trigger if exists medication_deliveries_clear_count_unknown on public.medication_deliveries;
create trigger medication_deliveries_clear_count_unknown
after insert on public.medication_deliveries
for each row execute function private.clear_medication_count_unknown();

create or replace function private.clear_count_unknown_on_shift_count()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.medications m
    set count_unknown_at = null, count_unknown_by = null, count_unknown_reason = null
    from public.controlled_med_count_lines l
    where l.count_id = new.id and m.id = l.medication_id and m.count_unknown_at <= new.counted_at;
  return null;
end;
$$;
revoke all on function private.clear_count_unknown_on_shift_count() from public, anon, authenticated;

drop trigger if exists controlled_med_counts_clear_count_unknown on public.controlled_med_counts;
create trigger controlled_med_counts_clear_count_unknown
after update of status on public.controlled_med_counts
for each row when (new.status = 'complete' and old.status <> 'complete')
execute function private.clear_count_unknown_on_shift_count();

-- SECURITY INVOKER so current_user tells a direct client write apart from the
-- two definer functions above (same technique as the payroll guards).
create or replace function private.guard_medication_count_unknown()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.count_unknown_at is null and new.count_unknown_by is null and new.count_unknown_reason is null then
      return new;
    end if;
  elsif (new.count_unknown_at, new.count_unknown_by, new.count_unknown_reason)
        is not distinct from (old.count_unknown_at, old.count_unknown_by, old.count_unknown_reason) then
    return new;
  end if;
  raise exception 'Record a count to clear an unknown count, or mark it unknown from the medication.'
    using errcode = '42501';
end;
$$;
grant execute on function private.guard_medication_count_unknown() to authenticated;

drop trigger if exists medications_guard_count_unknown on public.medications;
create trigger medications_guard_count_unknown
before insert or update on public.medications
for each row execute function private.guard_medication_count_unknown();

commit;
