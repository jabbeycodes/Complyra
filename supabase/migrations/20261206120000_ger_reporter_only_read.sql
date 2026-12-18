-- GER REPORTER-ONLY READ (simulation Phase 18 batch 3b; fix-lane decision
-- 2026-12-06): a direct support professional could read every event report
-- at their home — full record, including reports about other Individuals
-- filed by other staff — because ger_reports_select granted SELECT to any
-- agency member (private.has_agency). The chart path already denies a DSP
-- any GER section, so the two surfaces contradicted each other.
--
-- Decision: DSP read access to event reports is REPORTER-ONLY — a DSP sees
-- the reports they authored (list + full record), nothing else. House-wide
-- list and full-record read is for house manager and above (HM, PM,
-- administrator), nurses (they sit in the review chain and cover the
-- agency's homes clinically), and auditors (read everything, read-only —
-- founder ruling 2026-09-19). Filing is unchanged.
--
-- This replaces the permissive SELECT policy so the rule holds at the data
-- layer: a direct PostgREST query by a DSP returns only their own rows.
-- The restrictive scope policies (active membership, individual scope,
-- site scope) continue to apply on top, exactly as before. The API layers
-- enforce the identical rule in code (canReadGerReport in src/data/ger.ts)
-- so local and hosted behavior cannot drift.
--
-- Version surveyed free against main and every open PR branch at push time
-- (20261205120000–20261205160000 and 20261206110000 are taken).

drop policy ger_reports_select on public.ger_reports;

create policy ger_reports_select on public.ger_reports
for select to authenticated
using (
  created_by_user_id = (select auth.uid())
  or (select private.role_key_in(
    agency_id,
    '{administrator,house_manager,program_manager,nurse,auditor}'
  ))
);
