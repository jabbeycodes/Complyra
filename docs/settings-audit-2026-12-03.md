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
| Write-up at, warn staff at, reset after write-up | No hosted points ledger | Labelled in this PR; ledger needed |
| Days to dispute | Notice text only, no dispute form | Labelled; flow needed |
| Deduction per late item | Notice text only | Labelled; ledger needed |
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

1. Points ledger, warnings, write-ups, disputes (connects five settings).
2. Suspend and reactivate an agency; operator job health.
3. Platform defaults for new agencies, never retroactive; mandatory safeguards that cannot be unlocked.
4. Notification preferences with non-optional safety notices.
5. Move the fixed values above into rules; per-agency time zone.
6. Approval routing, then plans, billing and features once a provider is chosen.

## Owner decisions

1. Which safeguards may never be turned off or unlocked?
2. Billing provider and plans?
3. May an agency turn off any reminder, and which must stay on?
4. Should each agency have its own time zone?
5. Should a role editor be limited to permissions they hold themselves?
