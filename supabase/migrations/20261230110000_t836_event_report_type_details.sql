-- T836: an event report keeps the answers to its event type's own questions
-- (a fall: hurt, head strike, vital signs, who was told). The questions live in
-- src/data/gerTypeQuestions.ts; this is only where the answers are kept.
--
--   1. ger_reports.type_details: answers by question key.
--   2. A guard beside the workflow guard, which lists the event body column by
--      column and so would not notice this one: the answers lock when the
--      report is submitted, and only its author or a reviewer may edit them.
--
-- No report is changed. Reports already filed keep '{}' and read "Not
-- recorded". The database does not refuse a submitted report with blanks: a
-- copy of the app from before this change must still be able to file a fall.
-- Apply BEFORE the app ships; the old app keeps working. Safe to run twice.

begin;

alter table public.ger_reports
  add column if not exists type_details jsonb not null default '{}'::jsonb;

alter table public.ger_reports drop constraint if exists ger_reports_type_details_check;
alter table public.ger_reports add constraint ger_reports_type_details_check
  check (jsonb_typeof(type_details) = 'object');

comment on column public.ger_reports.type_details is
  'T836: answers to the event type''s own questions, by question key. Locked once submitted.';

create or replace function private.ger_reports_type_details_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.status not in ('draft', 'returned') then
    raise exception 'A submitted event report can no longer be edited.' using errcode = 'check_violation';
  end if;
  if not coalesce(
    (old.created_by_user_id = auth.uid() and private.has_permission(old.agency_id, 'ger.create'))
      or private.has_permission(old.agency_id, 'ger.review'), false) then
    raise exception 'Only the author or a reviewer can edit this event report.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke all on function private.ger_reports_type_details_guard() from public, anon, authenticated;

drop trigger if exists ger_reports_type_details_guard on public.ger_reports;
create trigger ger_reports_type_details_guard
before update on public.ger_reports
for each row when (old.type_details is distinct from new.type_details)
execute function private.ger_reports_type_details_guard();

commit;
