-- HR P0 / H-19 (verified live 2026-12-04, HR simulation phase 3): the
-- employee self-view (My Compliance, the staff member's own New Hire
-- Binder) told a staff member a certification was missing while HR saw
-- the same record as valid. Root cause: staff_certificates SELECT was
-- gated on hr.view_staff OR certificates.manage only, so a staff
-- member's read of their OWN certificate rows returned nothing and the
-- readiness roll-up reported "No evidence on file".
--
-- A staff member may now read their own certificate rows in their own
-- agency — exactly the record HR entered, same table, same values.
-- Writes are unchanged (certificates.manage only), and a staff member
-- still cannot read a colleague's certificates.

drop policy if exists staff_certificates_select_self on public.staff_certificates;
create policy staff_certificates_select_self on public.staff_certificates
for select to authenticated
using (
  user_id = (select auth.uid())
  and (select private.has_agency(agency_id))
);
