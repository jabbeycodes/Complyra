-- Issue #100: what staff saw after an as-needed (PRN) dose, kept on that dose.
--
-- The result used to be written only as an audit_events row for the medicine,
-- so the dose, the MAR and the monthly packet read as if nobody had checked.
-- prn_dose_logs gains the result and who recorded it, written once through
-- record_prn_result.
--
-- Until now managers, nurses and DSPs could also insert or update
-- prn_dose_logs directly through the API, past the reason, count and training
-- checks, and could have rewritten a result. The app only ever writes through
-- record_prn_dose, so the direct way is closed. Reading is unchanged.
--
-- No old audit entry is copied onto a dose: those entries name the medicine,
-- not the dose, so a copy could land on the wrong one.
--
-- Safe to run twice.

alter table public.prn_dose_logs
  add column if not exists result text,
  add column if not exists result_at timestamptz,
  add column if not exists result_by_user_id uuid references auth.users(id) on delete set null,
  add column if not exists result_by_name text;

revoke insert, update on public.prn_dose_logs from authenticated, anon;

create or replace function public.record_prn_result(p_dose_id uuid, p_result text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  dose prn_dose_logs%rowtype;
  m medications%rowtype;
  staff_name text;
  saw text := nullif(btrim(coalesce(p_result, ''), E' \t\r\n'), '');
  newest boolean;
begin
  select * into dose from prn_dose_logs where id = p_dose_id for update;
  select * into m from medications where id = dose.medication_id;
  if auth.uid() is null or dose.id is null or m.id is null
    or not private.can_read_individual(m.agency_id, m.individual_id)
    or not private.role_key_in(m.agency_id, array['administrator','house_manager','degreed_professional_manager','nurse','dsp']) then
    raise exception 'PRN dose not found or access denied.' using errcode = '42501';
  end if;
  if private.role_key_in(m.agency_id, array['dsp'])
    and not private.med_admin_cleared(m.agency_id, auth.uid()) then
    raise exception 'Medication actions unlock when your training is cleared.';
  end if;
  if private.individual_is_discharged(m.individual_id) then
    raise exception 'This person has been discharged. Their chart is read-only.' using errcode = '42501';
  end if;
  if saw is null then
    raise exception 'Record what you saw after the dose.';
  end if;
  if char_length(saw) > 500 then
    raise exception 'Keep the result to 500 characters.';
  end if;
  if dose.result is not null then
    raise exception 'A result is already on record for this dose.';
  end if;

  select full_name into staff_name from profiles where id = auth.uid();
  update prn_dose_logs
    set result = saw, result_at = now(), result_by_user_id = auth.uid(), result_by_name = coalesce(staff_name, '')
    where id = dose.id;

  -- The repeat reminder follows the newest dose and stops at a
  -- medication.prn_effectiveness entry, so an older dose's result gets its
  -- own action and leaves that reminder running.
  newest := not exists (
    select 1 from prn_dose_logs later
    where later.medication_id = dose.medication_id and later.logged_at > dose.logged_at);
  insert into audit_events(agency_id, actor_id, action, target_type, target_id, detail)
    values(m.agency_id, auth.uid(),
      case when newest then 'medication.prn_effectiveness' else 'medication.prn_effectiveness_earlier' end,
      'medication', m.id, 'Indication: ' || left(coalesce(dose.reason, ''), 240) || '. Result: ' || left(saw, 240) || '.');
end $$;

revoke all on function public.record_prn_result(uuid, text) from public, anon;
grant execute on function public.record_prn_result(uuid, text) to authenticated;
