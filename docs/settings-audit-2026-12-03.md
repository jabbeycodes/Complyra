# Settings audit, 2026-12-03

Scope: Platform Operator and Agency Administrator settings. Evidence is code and migrations on `main` plus PR 342. Production data and scheduled-job state were not read. Regulatory minimums were not verified, so none are claimed.

## Verdict

Agency settings are partly independent: 15 of 28 rules are open to the agency by default. Several settings save without acting in the hosted app, and a few areas have no setting at all. The operator controls agency review, rules, locks and AI, but not subscriptions, billing, features, suspension or platform defaults. Those need a data model first.

## Whose setting is it

| Level | Where | Examples |
|---|---|---|
| Platform | Operator console | Agency review, rule values and locks, AI service account |
| Agency | Agency Settings | Logo, roles, rules, due dates, consent types, pay, signatures |
| Home | Home page | Shift times, home facts |
| Personal | Your account | Signature, password |

## Saved, but not fully applied in the hosted app

| Setting | Evidence | Status |
|---|---|---|
| PRN uses before RN review | Only the demo raised the notice | Fixed in this PR |
| Write-up at, warn staff at, reset after write-up | No hosted points ledger | Connected by the points ledger (migration 20261203150000) |
| Days to dispute | Notice text only, no dispute form | Connected by the points ledger |
| Deduction per late item | Notice text only | Connected by the points ledger |
| Certification reminder days | Only the longest day is used, for the list | Labelled; per-day sending needed |
| Signature methods | Screen-enforced; the signing function does not check them | Open; "all off" now refused by the database |
| Rules fall back to defaults when loading fails | `loadOperatingRules`, `rulesFor` | Open: a custom rule can silently not apply |
| Unattended reminders | Need pg_cron, pg_net and two Vault secrets | Not verified in production |

## Permission boundaries

| Finding | Status |
|---|---|
| Administrator could not configure consent types | Fixed (app and migration) |
| The database allowed stripping the administrator role's locked permissions | Fixed (migration) |
| Roles editor: ungrouped, raw keys, edits lost on switching role | Fixed |
| `roles.manage` holders can give their own role any permission | Open: decide whether to add a ceiling |
| `recognition.view_winners`, `audit.export`, `acknowledgments.manage`, `acknowledgments.sign_own`, `delegation.templates.view` have no database check | Open: screen-enforced at most |
| The operator can unlock any rule, including the early-dose block | Open: needs an owner list of mandatory safeguards |
| Role changes record before and after, but not a reason | Open |

## Overlaps

- Overtime: Agency rules drive scheduling flags; Pay settings drive pay. Both state this.
- Lateness: Agency rules, Clock settings and fixed limits in `hr.ts` (5 and 15 minutes) all define late. The fixed limits should read the settings.
- Editors on other pages (pay, clock, templates, consent types) are now linked from the Settings section they belong to.

## Fixed in code, should be configurable

Order review lead 14 days, delegation acknowledgment 7 days, time-off day 8 hours, HR due-soon 30 days, consent window 30 days, physician order renewal 12 months, in-ratio training hours 20/8, Central time zone (54 files).

Keep fixed at platform level: sign-in throttle, kiosk PIN lockout, signature re-authentication lockout, audit log.

## Missing

| Area | Agency | Operator |
|---|---|---|
| Notification preferences | None, agency or personal | None |
| Approval workflows | Fixed by role | n/a |
| Automations | Fixed reminders only | n/a |
| Organizational structure | Homes only, no program settings | n/a |
| Subscriptions, plans, billing | None | None |
| Feature availability | n/a | None |
| Suspend and reactivate | n/a | None in use; draft PR 182 |
| Platform defaults for new agencies | n/a | Migration only |
| Integrations, system and job health | n/a | None; draft PR 190 |

Draft operator PRs 180-192 cover several of these, but conflict with `main` and carry old-dated migrations. Reuse their ideas; do not merge them as they stand.

## Build order

1. Points ledger, warnings, write-ups, disputes (connects five settings). Built in the follow-up PR.
2. Suspend and reactivate an agency; operator job health.
3. Platform defaults for new agencies, never retroactive; mandatory safeguards that cannot be unlocked.
4. Notification preferences with non-optional safety notices.
5. Move the fixed values above into rules; per-agency time zone.
6. Approval routing, then plans, billing and features once a provider is chosen.

## Owner decisions

The owner asked for these to be answered flexibly on 2026-12-03. Each answer is
a starting point that can be changed later by setting, not by code. Only the
points ledger is being built now; the rest are decisions to build from.

1. **Safeguards that may never be turned off.** Start with: the training
   clearance before medications, the early-dose block, the medication consent
   type, the audit log, sign-in and kiosk lockouts, and the administrator's
   two permissions. The platform operator keeps this as a list and may add to
   it, or mark an item "locked by default" so a single agency can be released
   with a written reason and an end date.
2. **Billing.** Keep plans separate from the payment company, so it can change.
   Start with Stripe, allow manual invoices and trials, and let the operator
   price by home, by Individual, or flat. No prices are set here.
3. **Reminders.** Always on: unrecorded doses, refusal and PRN reviews, event
   reports, write-ups, and expired orders. An agency may change their timing
   and add recipients. It may turn the other reminders off.
4. **Time zone.** Yes: one per agency, with an optional one per home. The
   default is America/Chicago, so nothing changes until someone sets it.
   Changes are dated and never move past records.
5. **Role editors.** Yes: an editor may grant only permissions they hold. The
   operator may turn this off for one agency's administrators.
