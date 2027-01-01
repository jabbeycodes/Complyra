-- PP-1: the index 20261224130000_fk_covering_indexes left to this change.
--
-- Payroll and every timecard screen list one agency's pay periods by start
-- date, and the overlap guard (20261219235000) searches the same way on each
-- create or date change. hr_pay_periods only had indexes that lead with id.
--
-- Safe to run twice. No rows change.
create index if not exists hr_pay_periods_agency_starts_on_idx
  on public.hr_pay_periods (agency_id, starts_on);
