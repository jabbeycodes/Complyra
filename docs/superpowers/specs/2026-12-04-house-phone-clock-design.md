# House switch for phone clock-in (design, approved 2026-12-04)

**Why:** staff clock in and out from the phone app, and a manager must be able to stop that for one house (for example, a house that requires the kiosk).

**Keep:** the per-person `hub.remote_punch` permission stays required. The kiosk is unchanged.

**Add:** one switch per house, "Clock in and out from the phone", on by default.
- Lives in Settings → Homes ("One home").
- Agency administrators and program managers change it for any house; a house manager only for their own house.
- Applies to staff whose home house (membership site) is that house. Staff with no home house are unaffected.
- When off, the phone/hub Time clock shows "Phone clock-in is turned off for your home. Use the house kiosk." with no button, and the database refuses the punch (`hr_punches_insert_remote`).
- Every change is written to `audit_events` with who and when.

**Approaches considered:** tie the punch to today's shift's house, ask the staffer to pick a house, or use their home house. Chosen: home house, because the founder asked to keep how punches work today (punches carry no house).

**Builder's calls:** a `sites.phone_clock_enabled` column; changes through `set_site_phone_clock()`, which checks the caller; an audit trigger on the column so any write path is logged; wording.

## Build notes (2026-12-04)

- Timecard reviewers (house managers by default) also follow the switch for their own phone punches. Entering a punch for their staff is unchanged.
- The screen check takes the session's agency (`phone_clock_allowed(p_agency_id)`), the same agency the punch rule checks.
- The browser demo only hides the button when a home is off; it does not refuse a punch made another way. The hosted app and the database refuse it.
