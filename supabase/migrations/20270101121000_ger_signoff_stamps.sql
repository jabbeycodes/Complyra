-- PR #103: the sign-off on an event report is the database's to write.
--
--   1. reviewed_at and resolved_at came from the caller's clock, so a direct
--      API call could backdate an approval or a closure, and resolved_by_user_id
--      could name somebody else. A signed-in caller's values are now replaced
--      with now() and their own id.
--   2. "Describe what happened", the reporter's name, signature and date were
--      checked in the app only. Moving a report to 'submitted' now needs them.
--   3. A new report could arrive with its follow-up already 'resolved', a
--      closure note or a review note, so a reporter could close their own
--      report by creating it closed. It now has to arrive untouched.
--
-- After approval the review itself (note, reviewer, time) is already locked:
-- private.ger_reports_workflow_guard (20261027120000) refuses any save that
-- changes it without a review decision, so the stamp below need not restore it.
--
-- The checks T836 left to the app (each event type's own questions) stay there.
-- No stored report is changed: the trigger acts on new saves. Drafts may still
-- be unfinished. Database jobs (no signed-in user) are not touched.
-- Safe to run twice.

begin;

create or replace function private.ger_reports_stamp_signoff()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_missing text[];
begin
  if auth.uid() is null then
    return new;
  end if;

  if new.status = 'submitted' and old.status is distinct from 'submitted' then
    v_missing := array_remove(array[
      case when btrim(new.description, E' \t\r\n') = '' then 'what happened' end,
      case when btrim(new.reporter_name, E' \t\r\n') = '' then 'the reporter''s name' end,
      case when btrim(new.reporter_signature, E' \t\r\n') = '' then 'the reporter''s signature' end,
      case when new.reporter_date is null then 'the report date' end
    ], null);
    if cardinality(v_missing) > 0 then
      raise exception 'Before this report is submitted, add: %.', array_to_string(v_missing, ', ')
        using errcode = 'check_violation';
    end if;
  end if;

  if new.status in ('approved', 'returned') and new.status is distinct from old.status then
    new.reviewed_at := now();
  end if;

  if new.resolution_status = 'resolved' and old.resolution_status is distinct from 'resolved' then
    new.resolved_at := now();
    new.resolved_by_user_id := auth.uid();
  else
    -- Before a closure, and after reopening one, caller-supplied sign-off
    -- fields cannot be planted or used to rewrite the previous closer.
    new.resolved_at := old.resolved_at;
    new.resolved_by_user_id := old.resolved_by_user_id;
  end if;
  return new;
end;
$$;
revoke all on function private.ger_reports_stamp_signoff() from public, anon, authenticated;

-- Triggers run by name: after the workflow and separation guards, which judge
-- what the caller sent, and before the deadline clocks (zz).
drop trigger if exists ger_reports_zy_stamp_signoff on public.ger_reports;
create trigger ger_reports_zy_stamp_signoff
before update on public.ger_reports
for each row execute function private.ger_reports_stamp_signoff();

-- The insert policy of 20261027120000, which promised this but did not check
-- review_note, resolution_status or closure_note. The app sends none of them.
alter policy ger_reports_insert on public.ger_reports
with check (
  created_by_user_id = (select auth.uid())
  and status = 'draft'
  and review_note = ''
  and reviewed_by_user_id is null
  and reviewed_at is null
  and resolution_status = 'unaddressed'
  and closure_note = ''
  and resolved_by_user_id is null
  and resolved_at is null
  and (select private.has_permission(agency_id, 'ger.create'))
  and (select private.role_key_in(agency_id, '{administrator,compliance_admin,house_manager,program_manager,nurse,dsp}'))
);

commit;
