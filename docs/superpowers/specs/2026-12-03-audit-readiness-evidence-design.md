# Audit readiness evidence (audit item C1)

Approved 2026-12-03: server-side read, 75% coverage default.

**Why.** Audit Me passed placeholders for every input except corrective actions, so one healthy action could show "100% ready".

**Approaches.** A (picked): one read-only database function that checks agency, permission and site. B: browser-only reads; rejected because row-level security makes "denied" and "none" look alike and the certificate read is not site-limited.

**Connected.** First Aid/CPR (certificates); abuse/neglect, HIPAA and event-reporting training (dated sign-offs that count as initialed); corrective actions. Medication aide: a lapsed certificate proves Unmet, otherwise Not evaluated. Everything else is Not evaluated, with the reason. Event reports show a count only, because state filing time is not stored.

**Rules.**
- Source states: ok, not_connected, not_permitted, failed. Only ok is scored.
- Staff checks, in order: any proven lapse = Unmet; any due inside the at-risk window = At risk; any missing record = Not evaluated (or Unmet if the agency chooses); all current = Met. No staff in scope = Not evaluated.
- Every mapped requirement must be satisfied; within one, any accepted record name counts. Names match exactly, ignoring case.
- A record expires at the earlier of its own date and recorded date + the agency interval. A future-dated record or one with no expiry is not evidence.
- An open corrective action with no owner or no due date is Unmet.
- Percentage shows only at or above the agency's coverage threshold.

**Agency configuration.** `hr_readiness_requirements` gains `dmh_requirement_id` and `dmh_record_keys`. Rules: `audit.readiness_coverage_percent` (75), `audit.readiness_at_risk_days` (30), `audit.missing_staff_records` (not_evaluated).

**Left to the builder (my calls).** The threshold can't go below 50, so no setting can bring back a percentage from one or two checks. Auditors are not counted as staff.

**Out of scope.** Capture screens for absent records, the agency-wide certificate read, C2 (single score), marketing, deploy.
