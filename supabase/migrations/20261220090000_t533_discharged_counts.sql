-- ============================================================================
-- T533 (2026-12-19): a discharged person drops out of every active count,
-- badge, worklist and reminder, while their archived chart stays readable.
--
-- 20261219230000_t456_individual_discharge.sql made the person read-only and
-- took them out of the house counts, the scorecard and the consent / packet /
-- physician-order sweeps. The PR #503 retest found what was left: notices
-- raised BEFORE the discharge kept counting in the bell badge and worklists,
-- and two server readers still counted the person. This migration closes
-- the server half; the client loaders filter on individuals.status (same PR).
--
--   1. private.retire_discharged_person_notices(agency, person): retires
--      (deletes) the person's UNREAD notices. Read notices stay as history,
--      like every other retire in this schema (sweep_consents,
--      retire_stale_missing_note_notices). A notice is about the person when
--      its entity is the person, a "person:..." key (a missing-consent gap),
--      or any row tied to the person (read from the catalog: every public
--      table with an individual_id column), or it links into their chart.
--      Event-report notices are exempt: a report about something that
--      happened before the discharge must still be reviewed and closed (T456).
--      Mirrors isNoticeAboutDischargedPerson in src/data/individualDischarge.ts.
--   2. A trigger on individuals runs it when the status turns 'discharged'
--      (discharge_individual is the only path that can do that), in the same
--      transaction as the discharge. A backfill runs it once for people
--      discharged before this migration.
--   3. public.sweep_care_screening: no care-review or screening notices for a
--      discharged person (body = 20261120120000_central_day_defaults.sql plus
--      the status filter).
--   4. public.list_open_physician_order_letters: a discharged person's
--      unsigned letter is no longer followed up (body =
--      20261201180000_physician_order_reminders.sql plus the status filter).
--
-- Idempotent: create-or-replace functions, drop-if-exists trigger; the
-- backfill only removes unread notices about discharged people.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Retire a discharged person's unread notices.
-- ----------------------------------------------------------------------------
create or replace function private.retire_discharged_person_notices(
  p_agency_id uuid,
  p_individual_id uuid
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_person text := p_individual_id::text;
  v_ids text[] := '{}';
  v_table text;
  v_found text[];
  v_count integer := 0;
begin
  if p_agency_id is null or p_individual_id is null then
    return 0;
  end if;

  -- Every row tied to the person: public tables with both an id and an
  -- individual_id column (event reports excluded, see the header).
  for v_table in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    where c.relkind in ('r', 'p') and not c.relispartition
      and c.relname <> 'ger_reports'
      and exists (select 1 from pg_attribute a
                  where a.attrelid = c.oid and a.attname = 'individual_id'
                    and not a.attisdropped and a.attnum > 0)
      and exists (select 1 from pg_attribute a
                  where a.attrelid = c.oid and a.attname = 'id'
                    and not a.attisdropped and a.attnum > 0)
  loop
    execute format(
      'select coalesce(array_agg(id::text), ''{}'') from public.%I where individual_id::text = $1',
      v_table)
      into v_found using v_person;
    v_ids := v_ids || v_found;
  end loop;

  delete from public.notifications n
  where n.agency_id = p_agency_id
    and n.type not like 'ger.%'
    and coalesce(n.entity_type, '') not in ('ger_report', 'incident')
    and (
      n.entity_id = v_person
      or n.entity_id like v_person || ':%'
      or n.entity_id = any (v_ids)
      or n.deep_link like '%/plans/' || v_person || '%'
    )
    and (case when n.user_id is not null then n.read_at is null
              else not exists (select 1 from public.notification_reads r
                               where r.notification_id = n.id) end);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.retire_discharged_person_notices(uuid, uuid)
  from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Run it when a person is discharged (same transaction).
-- ----------------------------------------------------------------------------
create or replace function private.retire_notices_on_discharge()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform private.retire_discharged_person_notices(new.agency_id, new.id);
  return null;
end;
$$;
revoke all on function private.retire_notices_on_discharge() from public, anon, authenticated;

drop trigger if exists individuals_retire_notices_on_discharge on public.individuals;
create trigger individuals_retire_notices_on_discharge
after update of status on public.individuals
for each row
when (old.status is distinct from 'discharged' and new.status = 'discharged')
execute function private.retire_notices_on_discharge();

-- ----------------------------------------------------------------------------
-- 3. Care reviews and screenings: active people only.
-- ----------------------------------------------------------------------------
create or replace function public.sweep_care_screening(p_agency_id uuid)
returns integer language plpgsql security definer set search_path=public as $$
declare queued integer;
begin
  if auth.role() is distinct from 'service_role' and not private.has_agency(p_agency_id) then raise exception 'Not allowed'; end if;
  with deadlines as (
    select p.id,p.individual_id,'care.review_overdue'::text as type,'Care plan review overdue'::text as title,min((j->>'review_on')::date) as due_on
    from individual_care_plans p cross join lateral jsonb_array_elements(p.items) j
    where p.agency_id=p_agency_id and p.status='active'
    group by p.id,p.individual_id having min((j->>'review_on')::date)<(now() at time zone 'America/Chicago')::date
    union all
    select s.id,s.individual_id,case when s.due_on<(now() at time zone 'America/Chicago')::date then 'screening.overdue' else 'screening.due_soon' end,
      'Health screening: '||t.name,s.due_on
    from individual_health_screenings s join health_screening_types t on t.id=s.type_id
    where s.agency_id=p_agency_id and s.completed_on is null and s.due_on<=(now() at time zone 'America/Chicago')::date+t.due_soon_days
  )
  insert into notifications(agency_id,user_id,type,title,body,deep_link,entity_type,entity_id,dedupe_key)
  select p_agency_id,m.user_id,d.type,d.title,i.full_name||': due '||d.due_on::text,
    '/plans/'||i.id::text||'#chart-care-plans','individual',i.id::text,d.type||':'||d.id::text||':'||d.due_on::text||':'||m.user_id::text
  from deadlines d join individuals i on i.id=d.individual_id and i.agency_id=p_agency_id
    and i.status='active'  -- T533: nothing is due for a discharged person
  join memberships m on m.agency_id=p_agency_id
    and (m.expires_on is null or m.expires_on>=(now() at time zone 'America/Chicago')::date)
    and ((m.role_key in ('nurse','house_manager') and m.site_id=i.site_id)
      or (m.role_key='program_manager' and d.type<>'care.review_overdue'))
  join profiles recipient on recipient.id=m.user_id and recipient.active and not recipient.must_change_password
  join agencies agency on agency.id=m.agency_id and agency.active and agency.status='active'
  where (auth.role()='service_role' or private.can_read_individual(p_agency_id,i.id))
    and (auth.role()='service_role' or private.has_agency(p_agency_id))
  on conflict(agency_id,dedupe_key) do nothing;
  get diagnostics queued = row_count;
  return queued;
end; $$;

-- ----------------------------------------------------------------------------
-- 4. Unsigned physician-order letters: active people only.
-- ----------------------------------------------------------------------------
create or replace function public.list_open_physician_order_letters(p_agency_id uuid)
returns table (
  id uuid,
  individual_id uuid,
  printed_on date,
  follow_up_on date
)
language sql
stable
security definer
set search_path = public
as $$
  select q.id,
         q.individual_id,
         (q.printed_at at time zone 'America/Chicago')::date,
         ((q.printed_at at time zone 'America/Chicago')::date
           + greatest(1, coalesce(private.rule_number(p_agency_id, null, 'expirations.order_signature_followup_days'), 14))::integer)
  from public.physician_order_requests q
  join public.individuals i on i.id = q.individual_id and i.agency_id = q.agency_id
    and i.status = 'active'  -- T533
  where q.agency_id = p_agency_id
    and q.status = 'awaiting_signature'
    and q.printed_at is not null
    and private.has_agency(p_agency_id)
    and private.can_read_individual(q.agency_id, q.individual_id)
  order by q.printed_at;
$$;

grant execute on function public.list_open_physician_order_letters(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 5. Backfill: people discharged before this migration.
-- ----------------------------------------------------------------------------
select private.retire_discharged_person_notices(i.agency_id, i.id)
from public.individuals i
where i.status = 'discharged';

commit;
