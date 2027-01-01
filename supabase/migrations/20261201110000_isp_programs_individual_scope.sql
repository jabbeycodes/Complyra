-- Phase 0 / audit S2: ISP programs follow the Individual's access.
--
-- isp_programs_select and isp_program_tasks_select only checked agency
-- membership, so a DSP at one home, HR, or anyone else in the agency could
-- read every Individual's ISP goals and tasks. Other care tables pair their
-- policies with a RESTRICTIVE individual-scope policy; these two never got
-- one. The writes were role-gated but not scoped either.
--
-- These restrictive policies AND with the existing permissive ones, so the
-- existing role rules still apply and the row must also be readable through
-- private.can_read_individual (site scope; a DSP's assigned site; requires
-- individuals.view, which HR does not hold).

begin;

drop policy if exists isp_programs_individual_scope on public.isp_programs;
create policy isp_programs_individual_scope on public.isp_programs
as restrictive for all to authenticated
using ((select private.can_read_individual(agency_id, individual_id)))
with check ((select private.can_read_individual(agency_id, individual_id)));

drop policy if exists isp_program_tasks_individual_scope on public.isp_program_tasks;
create policy isp_program_tasks_individual_scope on public.isp_program_tasks
as restrictive for all to authenticated
using (
  exists (
    select 1 from public.isp_programs p
    where p.id = isp_program_tasks.program_id
      and (select private.can_read_individual(p.agency_id, p.individual_id))
  )
)
with check (
  exists (
    select 1 from public.isp_programs p
    where p.id = isp_program_tasks.program_id
      and (select private.can_read_individual(p.agency_id, p.individual_id))
  )
);

commit;
