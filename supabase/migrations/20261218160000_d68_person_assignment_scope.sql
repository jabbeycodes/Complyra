-- ============================================================================
-- D68 retest (sim, 2026-12-18): a ONE-PERSON assignment exposed the whole
-- house. With the house assignment removed and only a single-person
-- assignment left, the DSP still saw every Individual at that person's house
-- plus the house in the site filter (after a full reload). Removing the
-- person assignment cleared everything, so the leak was the person row.
--
-- Root cause: every "does this assignment place someone at a house" check
-- resolved a row's house as coalesce(a.site_id, <the Individual's house>) —
-- and add_staff_assignment writes person rows WITH the person's house in
-- site_id (the Individual "assign staff" flow writes the same shape). So a
-- person row counted as a house row in private.can_read_site (sites_select →
-- the site filter; every audit_site_scope policy) and in
-- private.dsp_works_at_site (can_read_individual's DSP branch → the house
-- roster, charts, MAR).
--
-- The rule from here on, everywhere (D68 is on/off; this is its scope):
--   * A HOUSE-level row (individual_id is null) places the staffer at that
--     house — same as their membership home.
--   * A PERSON-level row (individual_id set) opens THAT ONE Individual —
--     their record and the rows tied to them — and never the house: not its
--     roster, its site row / filter entry, its house-level records, its D67
--     house group (site_group_reason already ignored person rows), its
--     staff-side scope (house-manager HR scope, "share a house"), or
--     delegation / corrective-action eligibility for anyone else there.
--
-- This supersedes, for person-level rows only, the 2026-09-25 agency rule
-- (20260925130000) that an Individual assignment let a DSP see everyone at
-- that Individual's house. Membership home and house assignments keep that
-- house-wide behaviour unchanged.
--
-- Changes (all create-or-replace / alter policy; no data change):
--   1. private.can_read_site — assignment branch counts house rows only.
--   2. private.dsp_works_at_site — house rows only.
--   3. private.holds_person_assignment (new) + private.can_read_individual —
--      a dsp / nurse / house_manager reads exactly the Individual a current
--      person row names (individuals.view still required).
--   4. Restrictive audit_site_scope policies (20260915023000) on the
--      individuals table and on every table carrying individual_id, plus
--      life_events_audit_site_scope: a row tied to an Individual the caller
--      holds a person row for passes the SITE restriction too (the
--      Individual restriction and every permissive policy still apply), so
--      the assigned person's chart, notes and MAR stay readable/writable
--      once the house is no longer readable. House-level rows
--      (individual_id null) stay house-gated; individuals writes are not
--      widened.
--   5. private.hr_hm_site_in_scope / hr_hm_subject_in_scope /
--      share_active_site / corrective_action_identity_guard — house rows only
--      (same bodies otherwise).
--   6. public.readable_individual_site_names() (new) — the HOUSE NAME of an
--      Individual the caller may read but whose house they may not, so the
--      person is labelled with their house instead of "Unknown site". Name
--      only; no site row, so no site filter entry.
--
-- Mirrors src/data/access.ts (assignmentCoversSite / assignmentCoversIndividual
-- / dspScopeCoversIndividual / dspRecipientCoversIndividual) and the local
-- API's workspace scope.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. can_read_site: house rows only.
-- ---------------------------------------------------------------------------
create or replace function private.can_read_site(p_agency_id uuid, p_site_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select private.has_agency(p_agency_id) and exists (
    select 1 from memberships m join sites s on s.agency_id = m.agency_id
    where m.user_id = auth.uid() and m.agency_id = p_agency_id and s.id = p_site_id
      and (
        m.role_key in ('administrator','compliance_admin','degreed_professional_manager','program_manager','auditor','hr')
        or m.site_id = p_site_id
        or (m.role_key in ('dsp','nurse','house_manager') and exists (
          select 1 from staff_assignments a
          where a.agency_id = p_agency_id
            and a.user_id = auth.uid()
            and a.individual_id is null
            and a.site_id = p_site_id
            and a.starts_on <= (now() at time zone 'America/Chicago')::date
            and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Chicago')::date)
        ))
      )
  );
$$;

-- ---------------------------------------------------------------------------
-- 2. dsp_works_at_site: house rows only (plus the membership home).
-- ---------------------------------------------------------------------------
create or replace function private.dsp_works_at_site(p_agency_id uuid, p_site_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from staff_assignments a
    where a.agency_id = p_agency_id and a.user_id = auth.uid()
      and a.individual_id is null
      and a.site_id = p_site_id
      and a.starts_on <= (now() at time zone 'America/Chicago')::date
  ) or exists (
    select 1 from memberships m
    where m.agency_id = p_agency_id and m.user_id = auth.uid()
      and m.site_id = p_site_id
  );
$$;

-- ---------------------------------------------------------------------------
-- 3. A person row opens exactly its Individual.
-- ---------------------------------------------------------------------------
create or replace function private.holds_person_assignment(p_agency_id uuid, p_individual_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_individual_id is not null
    and private.has_agency(p_agency_id)
    and exists (
      select 1 from memberships m
      where m.user_id = auth.uid() and m.agency_id = p_agency_id
        and m.role_key in ('dsp','nurse','house_manager')
    )
    and exists (
      select 1 from staff_assignments a
      where a.agency_id = p_agency_id
        and a.user_id = auth.uid()
        and a.individual_id = p_individual_id
        and a.starts_on <= (now() at time zone 'America/Chicago')::date
        and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Chicago')::date)
    );
$$;
revoke all on function private.holds_person_assignment(uuid, uuid) from public, anon;
grant execute on function private.holds_person_assignment(uuid, uuid) to authenticated;

create or replace function private.can_read_individual(p_agency_id uuid, p_individual_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select private.has_agency(p_agency_id)
    and private.has_permission(p_agency_id, 'individuals.view') and exists (
      select 1 from individuals i join memberships m on m.agency_id = i.agency_id
      where m.user_id = auth.uid() and i.agency_id = p_agency_id and i.id = p_individual_id
        and (
          (m.role_key <> 'dsp' and private.can_read_site(p_agency_id, i.site_id))
          or (m.role_key = 'dsp' and private.dsp_works_at_site(p_agency_id, i.site_id))
          or private.holds_person_assignment(p_agency_id, i.id)
        )
    );
$$;

-- ---------------------------------------------------------------------------
-- 4. The restrictive site policies let the assigned person's own rows
--    through (the Individual restriction still applies to them).
-- ---------------------------------------------------------------------------
do $$
declare t record;
begin
  for t in
    select p.tablename::text as tablename
    from pg_policies p
    where p.schemaname = 'public' and p.policyname = 'audit_site_scope'
      and p.tablename <> 'individuals'
      and exists (
        select 1 from information_schema.columns c
        where c.table_schema = 'public' and c.table_name = p.tablename and c.column_name = 'individual_id'
      )
  loop
    execute format(
      'alter policy audit_site_scope on public.%I '
      'using (site_id is null or private.can_read_site(agency_id, site_id) '
      'or (individual_id is not null and private.holds_person_assignment(agency_id, individual_id))) '
      'with check (site_id is null or private.can_read_site(agency_id, site_id) '
      'or (individual_id is not null and private.holds_person_assignment(agency_id, individual_id)))',
      t.tablename);
  end loop;

  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'individuals'
             and policyname = 'audit_site_scope') then
    -- Read only: writing an Individual's own row stays house-gated
    -- (individuals_write requires can_read_site as well).
    alter policy audit_site_scope on public.individuals
      using (site_id is null or private.can_read_site(agency_id, site_id)
             or private.holds_person_assignment(agency_id, id))
      with check (site_id is null or private.can_read_site(agency_id, site_id));
  end if;
end $$;

alter policy life_events_audit_site_scope on public.life_events
  using ((select private.can_read_site(agency_id, site_id))
         or (select private.holds_person_assignment(agency_id, individual_id)))
  with check ((select private.can_read_site(agency_id, site_id))
              or (select private.holds_person_assignment(agency_id, individual_id)));

-- ---------------------------------------------------------------------------
-- 5. Staff-side house scope: house rows only (bodies otherwise unchanged
--    from 20261120120000_central_day_defaults.sql).
-- ---------------------------------------------------------------------------
create or replace function private.hr_hm_site_in_scope(
  p_agency_id uuid, p_site_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.memberships m
    where m.user_id = auth.uid()
      and m.agency_id = p_agency_id
      and m.role_key = 'house_manager'
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      and p_site_id is not null
      and (
        m.site_id is null
        or m.site_id = p_site_id
        or exists (
          select 1
          from public.staff_assignments sa
          where sa.user_id = auth.uid()
            and sa.agency_id = p_agency_id
            and sa.individual_id is null
            and sa.site_id = p_site_id
            and sa.starts_on <= (now() at time zone 'America/Chicago')::date
            and (sa.ends_on is null or sa.ends_on >= (now() at time zone 'America/Chicago')::date)
        )
      )
  );
$$;

create or replace function private.hr_hm_subject_in_scope(
  p_agency_id uuid, p_staff_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.memberships m
    where m.user_id = auth.uid()
      and m.agency_id = p_agency_id
      and m.role_key = 'house_manager'
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      and (
        m.site_id is null
        or exists (
          select 1
          from (
            select m.site_id as site_id
            union
            select sa.site_id
            from public.staff_assignments sa
            where sa.user_id = auth.uid()
              and sa.agency_id = p_agency_id
              and sa.individual_id is null
              and sa.site_id is not null
              and sa.starts_on <= (now() at time zone 'America/Chicago')::date
              and (sa.ends_on is null or sa.ends_on >= (now() at time zone 'America/Chicago')::date)
          ) viewer_sites
          join (
            select sm.site_id as site_id
            from public.memberships sm
            where sm.user_id = p_staff_id
              and sm.agency_id = p_agency_id
              and (sm.expires_on is null or sm.expires_on >= (now() at time zone 'America/Chicago')::date)
              and sm.site_id is not null
            union
            select sa2.site_id
            from public.staff_assignments sa2
            where sa2.user_id = p_staff_id
              and sa2.agency_id = p_agency_id
              and sa2.individual_id is null
              and sa2.site_id is not null
              and sa2.starts_on <= (now() at time zone 'America/Chicago')::date
              and (sa2.ends_on is null or sa2.ends_on >= (now() at time zone 'America/Chicago')::date)
          ) subject_sites on subject_sites.site_id = viewer_sites.site_id
        )
      )
  );
$$;

create or replace function private.share_active_site(
  p_agency_id uuid,
  p_user_a uuid,
  p_user_b uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    with a_sites as (
      select m.site_id
      from public.memberships m
      where m.agency_id = p_agency_id
        and m.user_id = p_user_a
        and m.site_id is not null
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      union
      select sa.site_id
      from public.staff_assignments sa
      where sa.agency_id = p_agency_id
        and sa.user_id = p_user_a
        and sa.individual_id is null
        and sa.site_id is not null
        and sa.starts_on <= (now() at time zone 'America/Chicago')::date
        and (sa.ends_on is null or sa.ends_on >= (now() at time zone 'America/Chicago')::date)
    )
    select 1
    from a_sites s
    where exists (
      select 1
      from public.memberships m
      where m.agency_id = p_agency_id
        and m.user_id = p_user_b
        and m.site_id = s.site_id
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    )
    or exists (
      select 1
      from public.staff_assignments sa
      where sa.agency_id = p_agency_id
        and sa.user_id = p_user_b
        and sa.individual_id is null
        and sa.site_id = s.site_id
        and sa.starts_on <= (now() at time zone 'America/Chicago')::date
        and (sa.ends_on is null or sa.ends_on >= (now() at time zone 'America/Chicago')::date)
    )
  );
$$;

create or replace function private.corrective_action_identity_guard()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  placement_changed boolean := TG_OP = 'INSERT';
begin
  if TG_OP = 'UPDATE' then
    placement_changed :=
      new.site_id is distinct from old.site_id
      or new.assigned_to_user_id is distinct from old.assigned_to_user_id
      or new.qa_audit_id is distinct from old.qa_audit_id;
  end if;
  if new.title is null or trim(new.title) = '' then
    raise exception 'Give the corrective action a title.';
  end if;
  if new.assigned_to_user_id is not null and not exists (
    select 1 from memberships m
    where m.agency_id = new.agency_id and m.user_id = new.assigned_to_user_id
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
  ) then raise exception 'Assign an active member of this agency.'; end if;
  if placement_changed then
    if new.site_id is not null and not exists (
      select 1 from sites s
      where s.id = new.site_id and s.agency_id = new.agency_id
    ) then raise exception 'Choose a home in this agency.'; end if;
    if new.qa_audit_id is not null and not exists (
      select 1 from qa_audits qa
      where qa.id = new.qa_audit_id and qa.agency_id = new.agency_id
        and (new.site_id is null or qa.site_id = new.site_id)
    ) then raise exception 'The corrective action''s home must match its QA review.'; end if;
    if new.site_id is not null and new.assigned_to_user_id is not null
      and not exists (
        select 1 from memberships m
        where m.agency_id = new.agency_id and m.user_id = new.assigned_to_user_id
          and m.site_id = new.site_id
          and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      )
      and not exists (
        -- D68 retest: a house-level row only; a person-level row is not
        -- "working at that home".
        select 1 from staff_assignments a
        where a.agency_id = new.agency_id and a.user_id = new.assigned_to_user_id
          and a.individual_id is null
          and a.starts_on <= (now() at time zone 'America/Chicago')::date
          and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Chicago')::date)
          and a.site_id = new.site_id
      )
    then raise exception 'Assign corrective actions to staff who work at that home.'; end if;
  end if;
  if TG_OP = 'INSERT' and auth.role() = 'authenticated' then
    new.created_by_user_id := auth.uid();
  elsif TG_OP = 'UPDATE' and (
    new.agency_id <> old.agency_id
    or new.created_by_user_id <> old.created_by_user_id
    or new.id <> old.id
  ) then
    raise exception 'Corrective action identity cannot be changed.';
  end if;
  return new;
end $$;


-- ---------------------------------------------------------------------------
-- 6. House names for Individuals the caller may read without their house.
-- ---------------------------------------------------------------------------
create or replace function public.readable_individual_site_names()
returns table (id uuid, name text)
language sql
stable
security definer
set search_path = public
as $$
  select distinct s.id, s.name
  from public.individuals i
  join public.sites s on s.id = i.site_id and s.agency_id = i.agency_id
  where i.agency_id in (select m.agency_id from public.memberships m where m.user_id = auth.uid())
    and private.can_read_individual(i.agency_id, i.id)
    and not private.can_read_site(i.agency_id, s.id);
$$;
revoke all on function public.readable_individual_site_names() from public, anon;
grant execute on function public.readable_individual_site_names() to authenticated;

comment on function private.holds_person_assignment(uuid, uuid) is
  'D68 retest: the caller (dsp / nurse / house_manager) holds a current person-level staff assignment naming this Individual. Opens that Individual only — never their house.';
comment on function public.readable_individual_site_names() is
  'D68 retest: house names (id, name) for Individuals the caller may read but whose house they may not (a person-level assignment). A label only; the sites row itself stays unreadable.';

commit;
