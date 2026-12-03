# Audit readiness evidence plan

Spec: `../specs/2026-12-03-audit-readiness-evidence-design.md`. Executed natively, test first. No commit, push, merge or deploy without the owner's approval. Node 22; say "Individual".

1. `src/data/readinessEvidence.ts`: types and pure staff-check evaluation, tested.
2. `src/data/auditReadiness.ts`: use it, fix false results, add `readinessSummary`.
3. Migration `20261203120000_readiness_evidence.sql`, `supabase/tests/readiness_evidence.sql`, `rules.ts`.
4. `getReadinessEvidence()` in HostedApi and LocalApi; mapping fields in hrStore and Team Compliance.
5. Audit Me display. Then full unit suite, build, database tests, browser check.

Review focus: denied vs empty; mapping to a check that doesn't accept that record kind; one staff member with old and new records; pre-migration RPC missing; role scope leaving no staff.
