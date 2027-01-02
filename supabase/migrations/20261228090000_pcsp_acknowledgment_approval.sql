-- Who approved a filed PCSP's acknowledgment, and when, for the chart's Intake
-- status. Idempotent: safe to run again, or over a partly applied copy. A
-- second run never overwrites a stamp that is already there.

begin;

create table if not exists private.pcsp_acknowledgment_approvals (
  requirement_id uuid primary key references public.requirement_definitions(id) on delete cascade,
  approved_by uuid,
  approved_at timestamptz not null
);
-- Written by the trigger and read by the function below, never directly.
alter table private.pcsp_acknowledgment_approvals enable row level security;
revoke all on private.pcsp_acknowledgment_approvals from public, anon, authenticated;

-- Preserve approvals already recorded before the dedicated stamp existed.
insert into private.pcsp_acknowledgment_approvals (requirement_id, approved_by, approved_at)
select distinct on (requirement.id) requirement.id, event.actor_id, event.created_at
from public.requirement_definitions as requirement
join public.audit_events as event
  on event.target_id = requirement.id and event.agency_id = requirement.agency_id
  and event.action = 'requirement.approved' and event.target_type = 'requirement'
where requirement.category = 'PCSP acknowledgments'
  and requirement.document_version_id is not null
  and requirement.status <> 'pending_review'
order by requirement.id, event.created_at desc, event.id desc
on conflict (requirement_id) do nothing;

-- Capture the actor and timestamp in the same transaction as the approval.
create or replace function private.stamp_pcsp_acknowledgment_approval()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into private.pcsp_acknowledgment_approvals (requirement_id, approved_by, approved_at)
  values (new.id, auth.uid(), now())
  on conflict (requirement_id) do update
    set approved_by = excluded.approved_by, approved_at = excluded.approved_at;
  return new;
end;
$$;

revoke all on function private.stamp_pcsp_acknowledgment_approval() from public, anon, authenticated;

drop trigger if exists requirements_stamp_pcsp_approval on public.requirement_definitions;
create trigger requirements_stamp_pcsp_approval
after update of status on public.requirement_definitions
for each row
when (
  old.status = 'pending_review' and new.status <> 'pending_review'
  and new.category = 'PCSP acknowledgments' and new.document_version_id is not null
  and auth.uid() is not null
)
execute function private.stamp_pcsp_acknowledgment_approval();

-- Expose only the approval stamp to staff who can see the chart's Intake status.
-- General audit access remains subject to the audit_events policies.
create or replace function public.get_pcsp_acknowledgment_approval(p_individual_id uuid)
returns table (approved_by text, approved_at timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select actor.full_name, approval.approved_at
  from public.requirement_definitions as requirement
  join public.document_versions as version
    on version.id = requirement.document_version_id and version.agency_id = requirement.agency_id
  join public.documents as document
    on document.id = version.document_id and document.agency_id = version.agency_id
  join private.pcsp_acknowledgment_approvals as approval on approval.requirement_id = requirement.id
  left join public.profiles as actor on actor.id = approval.approved_by
  where requirement.individual_id = p_individual_id
    and document.individual_id = p_individual_id
    and document.kind = 'pcsp'
    and version.status <> 'archived'
    and requirement.category = 'PCSP acknowledgments'
    and requirement.status <> 'pending_review'
    and private.can_read_individual(requirement.agency_id, p_individual_id)
    and (
      private.has_permission(requirement.agency_id, 'documents.upload')
      or private.has_permission(requirement.agency_id, 'documents.review')
    )
  order by approval.approved_at desc, requirement.id desc
  limit 1;
$$;

revoke all on function public.get_pcsp_acknowledgment_approval(uuid) from public, anon;
grant execute on function public.get_pcsp_acknowledgment_approval(uuid) to authenticated;

commit;
