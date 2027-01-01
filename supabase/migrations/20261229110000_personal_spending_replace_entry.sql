-- X8: correcting a personal-funds entry is one transaction.
--
-- The app corrects an entry by recording a replacement and voiding the
-- original (the ledger is append-only). It sent those as two requests, so a
-- dropped connection between them left both entries counting against the
-- person's balance, and a retry was refused because the original had already
-- been replaced. This function does both or neither.
--
-- SECURITY INVOKER on purpose: it adds no access. Row security and
-- private.personal_spending_entries_guard() still decide who may record and
-- void, signed months, the balance floor, the replacement link, and stamp the
-- recorder, the voider and both times, exactly as for direct writes.
--
-- Additive: nothing existing changes, so it is safe to apply before the app
-- that calls it.

create or replace function public.replace_personal_spending_entry(
  p_entry_id uuid,
  p_reason text,
  p_entry_date date,
  p_kind text,
  p_location text,
  p_purpose text,
  p_amount_cents integer,
  p_note text,
  p_receipt_photo jsonb
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_original public.personal_spending_entries;
  v_replacement_id uuid;
begin
  -- The lock makes a second correction of the same entry wait, then see that
  -- it is already voided. Row security hides rows the caller may not change.
  select * into v_original
    from public.personal_spending_entries
   where id = p_entry_id
     for update;
  if not found then
    raise exception 'Personal spending entry not found.' using errcode = 'P0002';
  end if;
  if v_original.voided_at is not null then
    raise exception 'That entry is already voided.' using errcode = 'P0001';
  end if;

  insert into public.personal_spending_entries (
    agency_id, site_id, individual_id, entry_date, kind, location, purpose,
    amount_cents, note, receipt_photo, recorded_by, replaces_entry_id
  ) values (
    v_original.agency_id, v_original.site_id, v_original.individual_id,
    p_entry_date, p_kind, coalesce(p_location, ''), coalesce(p_purpose, ''),
    p_amount_cents, coalesce(p_note, ''), p_receipt_photo,
    (select auth.uid()), v_original.id
  )
  returning id into v_replacement_id;

  update public.personal_spending_entries
     set voided_at = now(),
         voided_by = (select auth.uid()),
         void_reason = btrim(p_reason),
         replaced_by_entry_id = v_replacement_id
   where id = v_original.id;
  if not found then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;

  return v_replacement_id;
end;
$$;

revoke all on function public.replace_personal_spending_entry(
  uuid, text, date, text, text, text, integer, text, jsonb
) from public, anon;
grant execute on function public.replace_personal_spending_entry(
  uuid, text, date, text, text, text, integer, text, jsonb
) to authenticated;
