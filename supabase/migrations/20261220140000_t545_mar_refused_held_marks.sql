-- T545 (iOS Simulator audit 2026-12-19): a Refused dose recorded on the
-- phone MAR did not stick visibly.
--
-- Before: the phone saved Refused / Held only as a med_dose_exceptions row
-- (an inventory event: kind, pills, reason, day). Nothing marked the dose
-- slot, so the pass still said "Not yet given", the form reopened fresh on
-- Given, the unmarked-dose sweep kept counting the dose, and a second staff
-- member could still record Given over a refusal.
--
-- After: Refused and Held are MAR dose outcomes. The phone writes a
-- med_dose_marks row for the exact (medication, day, time) slot with
-- status 'refused' or 'held', through the same path as Given/Missed/LOA/
-- On hold (window checks, late-entry reason, "Already ... by" conflict
-- refusal, correction history). The exception row is still written next to
-- it: it carries the reason and pill count and drives the refusal-streak
-- nurse review and the supply forecast.
--
-- Only the status check widens. No rows change; correct_med_dose_mark
-- passes p_status straight through to the same column, so the widened
-- check covers corrections too. App code that ships before this migration
-- is applied gets a check-violation error on a Refused save and shows it
-- (nothing is silently lost); apply this to hosted right after the merge.

do $$
declare
  existing record;
begin
  -- The original check was declared inline (auto-named). Drop any check on
  -- med_dose_marks that constrains status, whatever its name.
  for existing in
    select con.conname
      from pg_constraint con
     where con.conrelid = 'public.med_dose_marks'::regclass
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) ilike '%status%'
  loop
    execute format('alter table public.med_dose_marks drop constraint %I', existing.conname);
  end loop;
end;
$$;

alter table public.med_dose_marks
  add constraint med_dose_marks_status_check
  check (status in ('given', 'missed', 'loa', 'on_hold', 'refused', 'held'));
