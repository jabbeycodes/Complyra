-- PR #105: a health record that raises an alert (a fever, a seizure, a refused
-- meal, skin breakdown, a staff "concerning" flag...) waits until someone who
-- oversees care says what they did about it. Until now the alert was sent and
-- nothing showed whether anybody looked.
--
--   1. health_track_reviews: who reviewed a record, when, and what they did.
--      Written only by review_health_track_entry; never changed or deleted.
--   2. health_entry_needs_alert: the app's healthEntryNeedsAlert, here so the
--      list is worked out where the records are. supabase/tests/
--      health_record_reviews.sql holds one list of cases for both.
--   3. health_entries_to_review: the records still waiting. Correcting a record
--      to normal does not clear it, and a notification that failed to send does
--      not hide it.
--
-- Only records written from 2027-01-01 (Central) are asked for, so nobody
-- starts with years of old ones. Same people as voiding someone else's record:
-- administrator, compliance administrator, house manager, program manager and
-- nurse, each for the people they can already read.
--
-- No stored record is changed. Apply BEFORE or right after the app ships: the
-- app shows no review buttons until the table is there. Safe to run twice.

begin;

create table if not exists public.health_track_reviews (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  entry_id uuid not null references public.health_track_entries (id) on delete cascade,
  individual_id uuid not null references public.individuals (id) on delete cascade,
  note text not null check (btrim(note) <> '' and char_length(note) <= 500),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_by_name text not null default '',
  reviewed_at timestamptz not null default now()
);
create index if not exists health_track_reviews_entry_idx
  on public.health_track_reviews (entry_id, reviewed_at);
create index if not exists health_track_reviews_individual_idx
  on public.health_track_reviews (agency_id, individual_id);

alter table public.health_track_reviews enable row level security;
alter table public.health_track_reviews force row level security;
revoke all on public.health_track_reviews from public, anon, authenticated;
grant select on public.health_track_reviews to authenticated;
grant all on public.health_track_reviews to service_role;

-- Read by whoever can read the record's history.
drop policy if exists health_track_reviews_select on public.health_track_reviews;
create policy health_track_reviews_select on public.health_track_reviews
for select to authenticated
using (
  (select private.has_agency(agency_id))
  and (
    (select private.can_read_individual(agency_id, individual_id))
    or (select private.role_key_in(agency_id, '{nurse}'))
  )
);

-- A discharged person's chart is read-only.
drop trigger if exists zz_discharged_read_only on public.health_track_reviews;
create trigger zz_discharged_read_only before insert or update or delete on public.health_track_reviews
for each row execute function private.guard_discharged_care_write();

-- Family viewers never read it: the shared guard, as on every table.
select private.apply_viewer_guard_all();

create or replace function private.health_detail_number(p_value text)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when btrim(p_value) ~ '^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)$' then btrim(p_value)::numeric end;
$$;

create or replace function private.health_entry_needs_alert(p_kind text, p_details jsonb, p_flagged boolean)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_flagged, false) or coalesce(case p_kind
    when 'infection' then p_details->>'confirmedPositive' = 'yes'
    when 'seizure' then p_details->>'entryType' is distinct from 'no activity'
    when 'intake' then p_details->>'entryType' is distinct from 'fluid' and p_details->>'portion' = 'Refused'
    when 'elimination' then coalesce(p_details->>'entryType', '') not in ('urination', 'emesis') and p_details->>'bloodPresent' = 'yes'
    when 'skin' then p_details->>'observation' is not distinct from 'Open area / breakdown'
      or p_details->>'changeSinceLast' is not distinct from 'Worse'
    when 'glucose' then private.health_detail_number(p_details->>'readingMgDl') not between 70 and 250
    when 'vitals' then
      coalesce(private.health_detail_number(p_details->>'temperatureF') >= 100.4, false)
      or coalesce(private.health_detail_number(p_details->>'temperatureF') <= 95, false)
      or coalesce(private.health_detail_number(p_details->>'systolic') >= 140, false)
      or coalesce(private.health_detail_number(p_details->>'systolic') < 90, false)
      or coalesce(private.health_detail_number(p_details->>'diastolic') >= 90, false)
      or coalesce(private.health_detail_number(p_details->>'diastolic') < 60, false)
      or coalesce(private.health_detail_number(p_details->>'pulse') not between 60 and 100, false)
      or coalesce(private.health_detail_number(p_details->>'respirations') not between 12 and 20, false)
      or coalesce(private.health_detail_number(p_details->>'oxygenSaturation') < 92, false)
  end, false);
$$;
revoke all on function private.health_detail_number(text) from public, anon, authenticated;
revoke all on function private.health_entry_needs_alert(text, jsonb, boolean) from public, anon, authenticated;

create or replace function public.health_entries_to_review(p_agency_id uuid, p_individual_id uuid default null)
returns setof public.health_track_entries
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  c_from constant timestamptz := timestamptz '2027-01-01T00:00:00-06:00';
begin
  if auth.uid() is null
    or not private.has_agency(p_agency_id)
    or not private.has_permission(p_agency_id, 'health.record')
    or not private.role_key_in(p_agency_id, '{administrator,compliance_admin,house_manager,program_manager,nurse}') then
    return;
  end if;
  return query
  with waiting as materialized (
    select e.id
    from public.health_track_entries e
    join public.individuals i on i.id = e.individual_id and i.status is distinct from 'discharged'
    cross join lateral (
      -- When the newest wording that raised an alert was written: the record as
      -- it stands, or any earlier version of it.
      select max(v.written_at) as written_at
      from (
        select coalesce((select max(h.replaced_at) from public.health_track_entry_history h where h.entry_id = e.id), e.created_at) as written_at
        where private.health_entry_needs_alert(e.kind, e.details, e.flagged_abnormal)
        union all
        select earlier.written_at
        from (
          select h.kind, h.details, h.flagged_abnormal,
            coalesce(lag(h.replaced_at) over (order by h.replaced_at, h.id), e.created_at) as written_at
          from public.health_track_entry_history h
          where h.entry_id = e.id
        ) earlier
        where private.health_entry_needs_alert(earlier.kind, earlier.details, earlier.flagged_abnormal)
      ) v
    ) alert
    where e.agency_id = p_agency_id
      and (p_individual_id is null or e.individual_id = p_individual_id)
      and e.voided_at is null
      and alert.written_at >= c_from
      and not exists (select 1 from public.health_track_reviews r where r.entry_id = e.id and r.reviewed_at >= alert.written_at)
  )
  select e.*
  from public.health_track_entries e
  join waiting w on w.id = e.id
  where private.can_read_individual(e.agency_id, e.individual_id)
    or private.role_key_in(e.agency_id, '{nurse}')
  order by e.occurred_on desc, e.created_at desc;
end;
$$;
revoke all on function public.health_entries_to_review(uuid, uuid) from public, anon;
grant execute on function public.health_entries_to_review(uuid, uuid) to authenticated;

create or replace function public.review_health_track_entry(p_entry_id uuid, p_note text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_entry public.health_track_entries;
  v_note text := btrim(coalesce(p_note, ''), E' \t\r\n');
  v_id uuid;
begin
  select * into v_entry from public.health_track_entries where id = p_entry_id for share;
  if auth.uid() is null or v_entry.id is null
    or not private.has_agency(v_entry.agency_id)
    or not private.has_permission(v_entry.agency_id, 'health.record')
    or not private.role_key_in(v_entry.agency_id, '{administrator,compliance_admin,house_manager,program_manager,nurse}')
    or not (private.can_read_individual(v_entry.agency_id, v_entry.individual_id)
      or private.role_key_in(v_entry.agency_id, '{nurse}')) then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
  if private.individual_is_discharged(v_entry.individual_id) then
    raise exception 'This person has been discharged. Their chart is read-only.' using errcode = '42501';
  end if;
  if v_entry.voided_at is not null then
    raise exception 'This health record was voided.' using errcode = 'P0001';
  end if;
  -- A sign-off is meaningful only while this record's latest alert awaits one.
  if not exists (
    select 1 from public.health_entries_to_review(v_entry.agency_id, v_entry.individual_id) pending
    where pending.id = v_entry.id
  ) then
    raise exception 'This health record does not need review.' using errcode = 'P0001';
  end if;
  if v_note = '' then
    raise exception 'Say what was done about this record.' using errcode = 'P0001';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'Keep the note to 500 characters.' using errcode = 'P0001';
  end if;
  insert into public.health_track_reviews (agency_id, entry_id, individual_id, note, reviewed_by, reviewed_by_name)
  values (v_entry.agency_id, v_entry.id, v_entry.individual_id, v_note, auth.uid(),
    coalesce((select p.full_name from public.profiles p where p.id = auth.uid()), ''))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.review_health_track_entry(uuid, text) from public, anon;
grant execute on function public.review_health_track_entry(uuid, text) to authenticated;

commit;
