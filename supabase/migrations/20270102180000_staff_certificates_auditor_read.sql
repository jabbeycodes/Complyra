-- Auditors read staff certificates (read only).
--
-- Auditors read everything, read only, except Internal Messaging and Time Off
-- (canReadAsAuditor in src/data/permissions.ts). The app lets a current
-- auditor open certificates, and public.readiness_evidence already counts
-- them for one. The SELECT policies here were written before that read path
-- (20260913191500) and name only hr.view_staff, certificates.manage and the
-- person themselves. Row security filters without an error, so an auditor saw
-- "no certificates" for staff who have them.
--
-- Both policies below are added beside the existing ones, which are unchanged.
-- They need the auditor role AND its audit.read key: audit.read alone is held
-- by program managers and others, who still read no colleague's certificates.
-- Files: only one that a certificate record in the same agency points at, so
-- uploads HR has not accepted stay closed. No write policy changes.
--
-- Idempotent.

begin;

-- The database's copy of canReadAsAuditor.
create or replace function private.reads_as_auditor(p_agency_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_agency(p_agency_id)
    and private.role_key_in(p_agency_id, '{auditor}')
    and private.has_permission(p_agency_id, 'audit.read');
$$;
revoke all on function private.reads_as_auditor(uuid) from public, anon;
grant execute on function private.reads_as_auditor(uuid) to authenticated;

drop policy if exists staff_certificates_select_auditor on public.staff_certificates;
create policy staff_certificates_select_auditor on public.staff_certificates
for select to authenticated
using ((select private.reads_as_auditor(agency_id)));

drop policy if exists staff_certificates_storage_select_auditor on storage.objects;
create policy staff_certificates_storage_select_auditor on storage.objects
for select to authenticated
using (
  bucket_id = 'staff-certificates'
  and exists (
    select 1
    from public.staff_certificates c
    where c.storage_path = objects.name
      and c.agency_id::text = (storage.foldername(objects.name))[2]
      and private.reads_as_auditor(c.agency_id)
  )
);

commit;
