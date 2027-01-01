-- ============================================================================
-- X6: a follow-up is booked only when staff say so (2026-12-29)
--
-- A follow-up the provider asks for on a signed consultation form
-- (appointment_consultations.follow_up_required / follow_up_date) used to
-- read as booked as soon as any later visit with the same consultant existed
-- for that Individual. A routine visit booked the next day for an earlier
-- month hid a follow-up asked for months out.
--
--   appointments.follow_up_for_form_id  the consultation form whose
--     follow-up this visit books. Staff set it from the chart's Follow-ups
--     card (Book follow-up, or link a visit already on the calendar). The
--     app counts a follow-up as booked only while a live (not removed)
--     appointment carries its form's id: removing that booking reopens it.
--     One form per appointment carries at most one follow-up, so the form's
--     id names the follow-up.
--
--   private.appointment_follow_up_link  keeps the link honest: the form is
--     in the same agency, for the same Individual, asks for a follow-up, and
--     is not the visit's own form. Only roles that schedule appointments may
--     set, change or clear it (a DSP may update a visit to complete it under
--     appointments_complete, but never re-point a booking).
--
-- RLS: insert and update are granted on the whole table and appointments_write
-- / appointments_complete are row policies, so the new column is covered by
-- them as they stand; reads follow appointments_select. Additive, nullable,
-- safe to re-run. Apply before the app ships: until the column exists the
-- app's saves that name it fail, while every other save is unchanged.
-- ============================================================================

begin;

alter table public.appointments
  add column if not exists follow_up_for_form_id uuid
    references public.appointment_consultations (id) on delete set null;

-- Whole-table, like the other foreign-key indexes (20261224130000).
create index if not exists appointments_follow_up_for_form_idx
  on public.appointments (follow_up_for_form_id);

create or replace function private.appointment_follow_up_link()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_form record;
begin
  if tg_op = 'UPDATE' and new.follow_up_for_form_id is not distinct from old.follow_up_for_form_id then
    return new;
  end if;

  -- The foreign key's own "on delete set null" runs nested; let it through.
  if auth.uid() is not null
     and pg_trigger_depth() <= 1
     and not coalesce(private.role_key_in(
       new.agency_id,
       '{administrator,compliance_admin,house_manager,degreed_professional_manager,program_manager,nurse}'
     ), false) then
    raise exception 'Only staff who schedule appointments can link a follow-up booking.'
      using errcode = '42501';
  end if;

  if new.follow_up_for_form_id is null then
    return new;
  end if;

  select c.agency_id, c.individual_id, c.appointment_id, c.follow_up_required
    into v_form
    from public.appointment_consultations c
   where c.id = new.follow_up_for_form_id;
  if not found
     or v_form.agency_id is distinct from new.agency_id
     or v_form.individual_id is distinct from new.individual_id
     or v_form.follow_up_required is not true then
    raise exception 'That follow-up is not on this Individual''s chart.'
      using errcode = '23514';
  end if;
  if v_form.appointment_id = new.id then
    raise exception 'A visit cannot be the follow-up to itself.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.appointment_follow_up_link() from public, anon, authenticated;

drop trigger if exists appointments_follow_up_link on public.appointments;
create trigger appointments_follow_up_link
before insert or update of follow_up_for_form_id on public.appointments
for each row execute function private.appointment_follow_up_link();

commit;
