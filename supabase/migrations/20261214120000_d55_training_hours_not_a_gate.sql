-- ============================================================================
-- D55 (founder decision 2026-12-14): training HOURS are tracked, never
-- enforced. "The hours of training is not strict so shouldn't be a blocker
-- anywhere."
--
--   * private.med_admin_cleared(): the 20261211120000 body WITHOUT its hours
--     leg. private.training_hours_of() and private.training_hours_waived()
--     no longer influence the result at all — a staff member below any hours
--     figure passes. What still gates (unchanged): at least one training line
--     assigned, no line overdue, every line initialed or N/A, and for every
--     site on those lines both the staff signature and the House Manager
--     countersignature. Every caller inherits this — the dose-mark /
--     dose-exception RLS policies and record_prn_dose (20261031240000 /
--     20261120120000) and the onboarding 'training' item
--     (private.employee_onboarding_items, 20261213160000).
--   * The agency hours figures (training.in_ratio_min_hours /
--     _min_hm_hours) stay as rule rows — values and history untouched — but
--     are relabelled as a reference figure: no verdict reads them.
--
-- Kept intact, deliberately (records, not gates):
--   * private.training_hours_of() — the recorded hours (lines + sessions +
--     catalog completions, 20261214090000); still read by
--     public.waive_training_hours() to snapshot a waiver.
--   * public.training_hours_waivers, its guard trigger, the waive / revoke
--     RPCs and their Activity entries — D41 history stays; nothing requires
--     a waiver any more. private.training_hours_waived() is left defined
--     (no gate calls it) so nothing that might reference it breaks.
--
-- Idempotent: create-or-replace / plain updates.
-- ============================================================================

begin;

create or replace function private.med_admin_cleared(p_agency_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with reqs as (
    select r.id, r.site_id,
      case
        when r.status = 'waived_na' then 'waived_na'
        when exists (select 1 from public.training_signoffs s where s.requirement_id = r.id and s.na) then 'waived_na'
        when private.training_line_initialed(r.id) then 'complete'
        when r.status = 'overdue' or r.due_on < (now() at time zone 'America/Chicago')::date then 'overdue'
        else 'pending'
      end as resolved_status
    from public.training_requirements r
    where r.agency_id = p_agency_id and r.user_id = p_user_id
  ),
  sites as (select distinct site_id from reqs where site_id is not null)
  select
    (select count(*) from reqs) > 0
    -- D55: no hours leg. Hours are recorded (private.training_hours_of),
    -- never a condition here.
    and not exists (select 1 from reqs where resolved_status = 'overdue')
    and not exists (
      select 1 from reqs
      where resolved_status not in ('complete', 'waived_na', 'overdue')
    )
    and exists (select 1 from sites)
    and not exists (
      select 1 from sites st
      where not exists (
        select 1 from public.training_countersignatures c
        where c.agency_id = p_agency_id
          and c.user_id = p_user_id
          and c.site_id = st.site_id
          and c.staff_signed_at is not null
          and c.hm_signed_at is not null
      )
    );
$$;

grant execute on function private.med_admin_cleared(uuid, uuid) to authenticated;

-- The agency hours figures: a reference only (values and history untouched).
update public.rule_definitions
   set label = 'Training hours reference figure',
       help = 'For reference only. No clearance, readiness or medication check reads it.'
 where key = 'training.in_ratio_min_hours';

update public.rule_definitions
   set label = 'Of those, hours with the House Manager (reference)',
       help = 'For reference only. No clearance, readiness or medication check reads it.'
 where key = 'training.in_ratio_min_hm_hours';

commit;
