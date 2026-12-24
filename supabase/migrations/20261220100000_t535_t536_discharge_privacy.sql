-- ============================================================================
-- T535 + T536 (2026-12-19, Abbey discharge PM leg): discharge privacy.
--
-- T535: Activity search must not tie a person to an entry that hides them.
--   The discharge / re-admission / move entries (and person-level staff
--   assignment entries) never name the person: "<actor> discharged a person
--   from <house>. Reason: ...". But the word search matched every typed word
--   against the action and the detail, so a search for a person's name could
--   still land on the hidden entry by its other words. Example: a person
--   named like "<House word> <House word> Individual" matched
--   "individual.discharged" + "... from <House word> <House word> ...", and
--   the result list then showed "this name -> this discharge", the exact
--   association the entry hides.
--
--   Fix at the query layer: when the typed words name a person of the agency
--   (every word appears in one person's full name, the same word rule the
--   search uses), the search leaves out entries that withhold a person.
--   Generic searches ("discharged", a house name, a reason) still find them.
--
--   The name check has to read every person of the agency, including people
--   the caller may not open (HR reads Activity but not discharged charts), so
--   it is a definer function that returns ONE boolean and nothing else. It
--   answers only for readers of the full feed (the audit_events policies:
--   agency-wide audit readers, HR); anyone else gets a constant true
--   (which only hides entries they cannot read anyway), so it is not a name
--   oracle for non-readers. The names it checks are already shown to Activity
--   readers in "individual.created" entries ("<name> added at <house>").
--
--   Client: activitySearchNamesPerson / PERSON_WITHHELD_ACTIONS in
--   src/data/activityQuery.ts (hosted listActivity adds the exclusion to the
--   same audit_events query; the local store mirrors it).
--
-- T536: discharge history stays readable on the active chart after re-admit,
--   permission-gated like the archived view. individual_discharges carries
--   the free-text discharge / re-admission notes (they can name where the
--   person went). It was readable by anyone who reads the person, so once a
--   person was re-admitted the house staff could read every old note. The
--   select policy now also requires private.can_read_discharged() — the same
--   rule as the archive (agency-wide readers + holders of
--   individuals.discharge). The archive itself is unchanged: those readers
--   already passed can_read_individual for a discharged person.
--
-- Idempotent: create-or-replace functions, drop-if-exists policy.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- T535: entries that withhold the person they are about.
-- ----------------------------------------------------------------------------

create or replace function private.activity_entry_withholds_person(p_action text, p_metadata jsonb)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(p_action, '') in ('individual.discharged', 'individual.readmitted', 'individual.transferred')
    or (coalesce(p_action, '') like 'staff\_assignment.%' and coalesce(p_metadata ->> 'individual_id', '') <> '');
$$;
revoke all on function private.activity_entry_withholds_person(text, jsonb) from public, anon;
grant execute on function private.activity_entry_withholds_person(text, jsonb) to authenticated;

comment on function private.activity_entry_withholds_person(text, jsonb) is
  'T535: Activity entries that never name the Individual they are about (discharge, re-admission, move, person-level staff assignment). Mirrored by PERSON_WITHHELD_ACTIONS / activityWithholdsPerson in src/data/activityQuery.ts.';

-- Do the typed search words name a person of the agency? Every word (already
-- lower-cased letter/digit runs, see activitySearchTerms) must appear in the
-- same person's full name. Full-feed Activity readers only; anyone else gets true.
create or replace function public.activity_search_names_person(p_agency_id uuid, p_terms text[])
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_terms text[];
begin
  -- The readers of other people's withheld entries, exactly as the
  -- audit_events policies admit them: agency-wide audit readers
  -- (audit_select) and HR's full feed (audit_select_hr_full). Everyone else
  -- (house staff read only their own entries) gets a constant.
  if not (
    (select private.has_agency(p_agency_id))
    and (
      (
        (select private.has_permission(p_agency_id, 'audit.read'))
        and (select private.role_key_in(p_agency_id, array['administrator', 'compliance_admin',
          'degreed_professional_manager', 'program_manager', 'auditor']))
      )
      or (
        (select private.role_key_in(p_agency_id, array['hr']))
        and (select private.can_read_activity_log(p_agency_id))
      )
    )
  ) then
    return true;
  end if;

  select coalesce(array_agg(distinct t), '{}')
  into v_terms
  from (
    select lower(btrim(x)) as t
    from unnest(coalesce(p_terms, '{}'::text[])) as x
    limit 8
  ) cleaned
  where t <> '';

  if cardinality(v_terms) = 0 then
    return false;
  end if;

  return exists (
    select 1
    from public.individuals i
    where i.agency_id = p_agency_id
      and not exists (
        select 1 from unnest(v_terms) as term
        where position(term in lower(i.full_name)) = 0
      )
  );
end;
$$;
revoke all on function public.activity_search_names_person(uuid, text[]) from public, anon;
grant execute on function public.activity_search_names_person(uuid, text[]) to authenticated;

comment on function public.activity_search_names_person(uuid, text[]) is
  'T535: true when every search word appears in one Individual''s full name (any status). The Activity search then leaves out entries that withhold a person. Answers only for full-feed Activity readers (constant true otherwise).';

-- ----------------------------------------------------------------------------
-- T536: discharge history (with its notes) for archive readers only.
-- ----------------------------------------------------------------------------

drop policy if exists individual_discharges_select on public.individual_discharges;
create policy individual_discharges_select on public.individual_discharges
for select to authenticated
using (
  (select private.can_read_individual(agency_id, individual_id))
  and (select private.can_read_discharged(agency_id))
);

commit;
