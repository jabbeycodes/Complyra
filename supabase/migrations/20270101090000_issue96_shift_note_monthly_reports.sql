-- Issue #96: the manager's monthly summary of an Individual's shift notes.
--
-- One row per Individual per calendar month ("YYYY-MM"). The scores, the day
-- grid and the staff log on the report are read from shift_notes each time;
-- only the written summary and its signature are stored.
--
-- Access is decided here, not only in the app:
-- - Read: whoever may read this Individual (private.can_read_individual), the
--   same rule as the shift notes the report is made from.
-- - Write: program managers and administrators who may read the Individual.
-- - Who wrote, who signed and when are stamped from the signed-in user.
-- - A signed summary cannot be changed. Its one allowed change is being
--   re-opened, which clears the signature, keeps the signed text in
--   signed_versions, and is written to the Activity log in the same save.
-- - No signed-in role may delete a row.
--
-- Safe to run twice. Changes no existing rows.
begin;

create table if not exists public.shift_note_monthly_reports (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  individual_id uuid not null references public.individuals (id) on delete cascade,
  program_id uuid references public.isp_programs (id) on delete set null,
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  narrative text not null default '' check (char_length(narrative) <= 20000),
  signed_by uuid references public.profiles (id) on delete set null,
  signed_by_name text not null default '',
  signed_by_title text not null default '',
  signed_at timestamptz,
  -- Each signed text that was later re-opened, oldest first.
  signed_versions jsonb not null default '[]'::jsonb,
  created_by uuid references public.profiles (id) on delete set null,
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (agency_id, individual_id, month)
);

create index if not exists shift_note_monthly_reports_individual_idx
  on public.shift_note_monthly_reports (individual_id);

alter table public.shift_note_monthly_reports enable row level security;
alter table public.shift_note_monthly_reports force row level security;
revoke all on public.shift_note_monthly_reports from public, anon, authenticated;
grant select, insert, update on public.shift_note_monthly_reports to authenticated;
grant all on public.shift_note_monthly_reports to service_role;

drop policy if exists shift_note_monthly_reports_select on public.shift_note_monthly_reports;
create policy shift_note_monthly_reports_select on public.shift_note_monthly_reports
for select to authenticated
using ((select private.can_read_individual(agency_id, individual_id)));

drop policy if exists shift_note_monthly_reports_insert on public.shift_note_monthly_reports;
create policy shift_note_monthly_reports_insert on public.shift_note_monthly_reports
for insert to authenticated
with check (
  (select private.role_key_in(agency_id, '{administrator,program_manager}'))
  and (select private.can_read_individual(agency_id, individual_id))
);

drop policy if exists shift_note_monthly_reports_update on public.shift_note_monthly_reports;
create policy shift_note_monthly_reports_update on public.shift_note_monthly_reports
for update to authenticated
using (
  (select private.role_key_in(agency_id, '{administrator,program_manager}'))
  and (select private.can_read_individual(agency_id, individual_id))
)
with check (
  (select private.role_key_in(agency_id, '{administrator,program_manager}'))
  and (select private.can_read_individual(agency_id, individual_id))
);

create or replace function private.shift_note_monthly_report_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_name text;
  v_title text;
begin
  -- Seeds and maintenance (no signed-in person) are not stamped. Neither is the
  -- foreign keys' own "set null" when a plan or an account is deleted.
  if v_user is null or pg_trigger_depth() > 1 then
    return new;
  end if;
  select p.full_name, p.job_title into v_name, v_title from public.profiles p where p.id = v_user;

  if new.program_id is not null and not exists (
    select 1 from public.isp_programs g
    where g.id = new.program_id and g.agency_id = new.agency_id and g.individual_id = new.individual_id
  ) then
    raise exception 'That ISP program belongs to someone else.' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    new.signed_by := null;
    new.signed_by_name := '';
    new.signed_by_title := '';
    new.signed_at := null;
    new.signed_versions := '[]'::jsonb;
    new.created_by := v_user;
    new.created_by_name := coalesce(v_name, '');
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;

  if (new.id, new.agency_id, new.individual_id, new.month, new.created_by, new.created_by_name, new.created_at)
     is distinct from
     (old.id, old.agency_id, old.individual_id, old.month, old.created_by, old.created_by_name, old.created_at) then
    raise exception 'The Individual, month and author of a monthly summary cannot be changed.' using errcode = '42501';
  end if;
  new.signed_versions := old.signed_versions;
  new.updated_at := now();

  if old.signed_at is not null then
    if new.signed_at is not null
       or new.narrative is distinct from old.narrative
       or new.program_id is distinct from old.program_id then
      raise exception 'This summary is signed. Re-open it before editing.' using errcode = '42501';
    end if;
    new.signed_by := null;
    new.signed_by_name := '';
    new.signed_by_title := '';
    new.signed_versions := old.signed_versions || jsonb_build_array(jsonb_build_object(
      'narrative', old.narrative,
      'signedByName', old.signed_by_name,
      'signedByTitle', old.signed_by_title,
      'signedAt', old.signed_at,
      'reopenedByName', coalesce(v_name, ''),
      'reopenedAt', now()
    ));
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
    values (old.agency_id, v_user, 'shift_note_report.reopened', 'shift_note_monthly_report', old.id,
      format('Monthly shift note summary for %s re-opened. It was signed by %s.', old.month, old.signed_by_name));
  elsif new.signed_at is not null then
    -- What is signed is what was saved, never text that arrives with the signature.
    if new.narrative is distinct from old.narrative or btrim(old.narrative) = '' then
      raise exception 'Save the monthly summary before signing it.' using errcode = '23514';
    end if;
    new.signed_by := v_user;
    new.signed_by_name := coalesce(v_name, '');
    -- The app sends the role's name for someone with no job title on file.
    new.signed_by_title := coalesce(nullif(btrim(v_title), ''), left(new.signed_by_title, 200));
    new.signed_at := now();
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
    values (old.agency_id, v_user, 'shift_note_report.signed', 'shift_note_monthly_report', old.id,
      format('Monthly shift note summary for %s signed.', old.month));
  else
    new.signed_by := null;
    new.signed_by_name := '';
    new.signed_by_title := '';
  end if;
  return new;
end;
$$;
revoke all on function private.shift_note_monthly_report_guard() from public, anon, authenticated;

drop trigger if exists shift_note_monthly_report_guard on public.shift_note_monthly_reports;
create trigger shift_note_monthly_report_guard
before insert or update on public.shift_note_monthly_reports
for each row execute function private.shift_note_monthly_report_guard();

-- Match the existing chart protections for every new Individual table.
-- Family viewers use a separate read-only face sheet, not direct table access.
select private.apply_viewer_guard_all();

-- A discharged Individual's chart is read-only, including monthly summaries.
drop trigger if exists zz_discharged_read_only on public.shift_note_monthly_reports;
create trigger zz_discharged_read_only
before insert or update or delete on public.shift_note_monthly_reports
for each row execute function private.guard_discharged_care_write();

commit;
