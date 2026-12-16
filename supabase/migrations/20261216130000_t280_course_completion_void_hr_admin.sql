-- ============================================================================
-- T280 / D56 (founder ruling, 2026-12-15): voiding a course completion is
-- HR/Admin-only, and nobody voids their own completion.
--
-- Before: public.void_training_course_completion (20261214090000) let the
-- person who RECORDED a completion void it — so a DSP could void the
-- self-paced completion they attested to, from "My course completions".
-- An attested completion is a compliance record.
--
-- After (enforced twice at the data layer, both layers needed):
--
--   1. public.void_training_course_completion — the only write path — now
--      requires the caller to hold an HR or administrator seat in the
--      completion's agency (private.role_key_in(agency, '{administrator,hr}'),
--      the seat pin performance_records and open_shifts already use), and
--      refuses a void of the caller's OWN completion, whatever their seat.
--      The "recorder may void" branch is gone. A reason is still required.
--
--   2. private.training_course_completions_guard (the frozen-row trigger)
--      now also checks the void stamp itself: voided_by must hold an HR or
--      administrator seat in the agency, must not be the staff member the
--      completion belongs to, and (for a signed-in caller) must be the
--      caller. So a future SECURITY DEFINER path cannot bypass the rule.
--      The table's check constraint already requires a non-blank reason on
--      every void stamp.
--
-- Unchanged: void never deletes (the row stays, stamped voided_at /
-- voided_by / void_reason); private.training_hours_of() already skips voided
-- rows, so earned hours roll back; assignments carry no status — a course's
-- state is derived from the standing completion — so the assignment reopens.
-- The Activity-log entry is unchanged.
--
-- Idempotent: create-or-replace only.
-- ============================================================================

begin;

create or replace function private.training_course_completions_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'A course completion cannot be deleted — void it with a reason.';
  end if;
  if new.id <> old.id or new.agency_id <> old.agency_id or new.course_id <> old.course_id
     or new.user_id <> old.user_id or new.completed_on <> old.completed_on
     or new.course_title <> old.course_title or new.delivery_type <> old.delivery_type
     or new.hours_credited <> old.hours_credited or new.hours_with_hm <> old.hours_with_hm
     or new.trainer_user_id is distinct from old.trainer_user_id
     or new.trainer_name is distinct from old.trainer_name
     or new.attestation is distinct from old.attestation
     or new.recorded_by <> old.recorded_by or new.recorded_by_name <> old.recorded_by_name
     or new.recorded_at <> old.recorded_at then
    raise exception 'A course completion cannot be edited — void it and record it again.';
  end if;
  if old.voided_at is not null then
    raise exception 'This course completion is already voided.';
  end if;
  -- T280 / D56: the void stamp itself must name an HR/Admin seat that is not
  -- the staff member, and (when someone is signed in) must be that caller.
  if new.voided_at is not null then
    if new.voided_by is null or not exists (
      select 1 from public.memberships m
      where m.agency_id = new.agency_id and m.user_id = new.voided_by
        and m.role_key in ('administrator', 'hr')
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    ) then
      raise exception 'Only HR or an administrator can void a course completion.';
    end if;
    if new.voided_by = new.user_id then
      raise exception 'Nobody can void their own course completion — another HR or administrator seat must.';
    end if;
    if auth.uid() is not null and new.voided_by <> auth.uid() then
      raise exception 'A void is stamped with the person voiding it.';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.training_course_completions_guard() from public, anon, authenticated;

create or replace function public.void_training_course_completion(
  p_completion_id uuid,
  p_reason text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.training_course_completions;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_staff text;
begin
  select x.* into v_row from public.training_course_completions x
  where x.id = p_completion_id and private.has_agency(x.agency_id)
  for update;
  if v_row.id is null then
    raise exception 'Course completion not found.';
  end if;
  if not private.role_key_in(v_row.agency_id, '{administrator,hr}') then
    raise exception 'Only HR or an administrator can void a course completion.';
  end if;
  if v_row.user_id = auth.uid() then
    raise exception 'Nobody can void their own course completion — another HR or administrator seat must.';
  end if;
  if v_row.voided_at is not null then
    raise exception 'This course completion is already voided.';
  end if;
  if v_reason = '' then
    raise exception 'Write why this completion is being voided.';
  end if;
  update public.training_course_completions
     set voided_at = now(), voided_by = auth.uid(), void_reason = v_reason
   where id = v_row.id;
  select full_name into v_staff from public.profiles where id = v_row.user_id;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_row.agency_id, auth.uid(), 'training.course_completion_voided', 'training_course_completion', v_row.id,
          format('Completion of "%s" on %s voided for %s (%s hours no longer counted): %s',
                 v_row.course_title, v_row.completed_on, coalesce(v_staff, 'a staff member'),
                 to_char(v_row.hours_credited, 'FM990.00'), v_reason),
          jsonb_build_object('course_id', v_row.course_id, 'user_id', v_row.user_id, 'reason', v_reason));
end;
$$;
revoke all on function public.void_training_course_completion(uuid, text) from public, anon;
grant execute on function public.void_training_course_completion(uuid, text) to authenticated;

commit;
