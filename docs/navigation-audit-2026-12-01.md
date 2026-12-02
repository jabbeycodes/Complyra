# Navigation, routing and IA audit

Date: 1 Dec 2026 · Branch: `feature/marketing-hallmark-hero` · Follows `docs/audit-2026-11-30.md` (items U1, U4, U5, A2).

## How this was tested

| Evidence | What was done |
| --- | --- |
| **Browser sweep, all 9 demo accounts** | `tests/nav-audit-discovery.spec.ts` signed in as each seeded demo account on the local demo build: Sarah Mitchell and Omar Haddad (administrators), Melissa Grant (program manager), James Wilson (house manager), Cameron Price (nurse), Tanya Brooks (HR), Mark Delaney (auditor), Alex Morgan (DSP), and `platform.owner` (COMPLYRER-MO). For each one it clicked every sidebar item, opened all 40 page keys by direct URL on a fresh load, and pressed Back and Forward. The first run, on the old build, showed Back leaving the app. The final run on the fixed build: **9 of 9 passed** (12 min). |
| **Browser, by hand** | In the in-app browser as the house manager: Sites → Willow House → Individuals tab → Reese Lang's chart, then reload, Back, Back, Forward. I pasted chart links for Individuals at other homes. As the DSP: 10 refused or legacy URLs, the phone shell's bottom nav with Back, and the switch from mobile to desktop. |
| **Regression specs** | New `tests/navigation-routing.spec.ts` (5 tests), plus the existing programs-nav, mobile-platform-nav, mobile-shell, chart-tabs, site-detail-tabs-audit, settings-discovery, auditor-readonly and permissions-site-scope specs: **47 of 47 passed**. |
| **Code** | `pageVisible` gates, `CANONICAL_PAGE_ORDER`, the sidebar config, every hard-coded `navigate()`/`onOpenPage()` target (20 distinct targets, all real pages), notification deep links, and the mobile→desktop mapping. |

**Not verified:** the hosted demo on production Supabase. My rules don't let me type passwords into a production site. The local demo uses the same seeded accounts and the same `pageVisible` gates, but it runs on `LocalApi`, not on `HostedApi` with RLS. I also didn't test native iOS or Android builds. The Android hardware Back button follows WebView history, and the fix below adds history entries for it to step back through, but I haven't run it on a device.

## Route inventory

Every page now has one address. Old label bookmarks (`#Sites%20%26%20programs`) and notification paths (`/meds`, `/audit`, `/corrective-actions/…`, `/checklists/…`) still resolve, then settle on the new address. Drill-downs carry their id. `src/navigation/routes.ts` is the single route table.

| Drill-down | Address | Opened from |
| --- | --- | --- |
| Individual chart | `#/plans/<individualId>` (optional `#chart-…` section) | Individuals, site Individuals tab, Appointments, Intake, search, notifications |
| Site detail | `#/sites/<siteId>` | Sites & programs, the mobile→desktop switch, breadcrumbs |
| Requirement category | `#/requirements/<category>` | Requirements filters |

These aren't pages and aren't routes: the site-detail tabs keyed `House Card` and `ShiftNotes` (they use `pageVisible` as a gate only), in-page anchors (`#chart-meds`, `#help-faq`), and the kiosk clock (`#/clock/k/…`).

### Role × page matrix (observed in the browser)

● in that role's sidebar and opens · ○ opens by URL, reached from the bottom bar or a filter · — refused, redirects to the role's home page

| Page | Address | Admin | PM | HM | Nurse | HR | Auditor | DSP | Platform |
|---|---|---|---|---|---|---|---|---|---|
| Overview | `#/overview` | ● | ● | ● | ● | ● | ● | — | ● |
| Scheduling | `#/scheduling` | ● | ● | ● | — | — | — | — | ● |
| Platform | `#/platform` | — | — | — | — | — | — | — | ● |
| Individuals | `#/individuals` | ● | ● | ● | ● | — | ● | ● | ● |
| Appointments | `#/appointments` | ● | ● | ● | ● | — | ● | ● | ● |
| Consents | `#/consents` | ● | ● | ● | ● | — | ● | ● | ● |
| Sites & programs | `#/sites` | ● | ● | ● | ● | ● | ● | ● | ● |
| Intake | `#/intake` | ● | ● | ● | ● | — | — | — | ● |
| Staff | `#/staff` | ● | ● | ● | — | ● | ● | — | ● |
| Roles & access | `#/roles` | ● | — | — | — | — | — | — | ● |
| Requirements | `#/requirements` | ● | ● | ● | ● | — | ● | ● | ● |
| Documents | `#/documents` | ● | ● | ● | ● | — | ● | ● | ● |
| Document upload | `#/documents/upload` | ● | ● | ● | ● | — | — | — | ● |
| Review queue | `#/review-queue` | ● | ● | — | ● | — | ● | — | ● |
| Extraction review | `#/documents/extractions` | ● | ● | — | ● | — | — | — | ● |
| Audit center | `#/audit-center` | ● | ● | ● | ● | — | ● | — | ● |
| Audit Me | `#/audit-me` | ● | ● | ● | ● | — | ● | — | ● |
| QA Review | `#/qa` | ● | ● | ● | ● | — | ● | — | ● |
| Report Library | `#/reports` | ● | ● | ● | ● | — | ● | — | ● |
| Acknowledgments | `#/acknowledgments` | ● | ● | ● | ● | — | ● | ● | ● |
| Activity log | `#/activity` | ● | ● | ● | ● | — | ● | — | ● |
| AI settings | `#/ai-settings` | — | — | — | — | — | — | — | ● |
| Training | `#/training` | ● | ● | ● | ● | ● | ● | ● | ● |
| Delegations | `#/delegations` | ● | ● | ● | ● | — | ● | ● | ● |
| Certificates | `#/certificates` | ● | — | ● | — | ● | ● | — | ● |
| Weekly checklist | `#/weekly-checklist` | ● | — | ● | — | — | — | — | ● |
| Checklist assignments | `#/checklist-assignments` | ● | ● | — | — | — | — | — | ● |
| Supply forecast | `#/supply-forecast` | ● | ● | ● | ● | — | ● | ● | ● |
| Medication orders | `#/medication-orders` | ● | ● | ● | ● | — | ● | — | ● |
| Mileage | `#/mileage` | ● | ● | ● | ● | ● | — | ● | ● |
| Employee Hub | `#/hub` | ● | ● | ● | ● | ● | ● | ● | ● |
| Messages | `#/messages` | ● | ● | ● | ● | ● | — | ● | ● |
| Recognition | `#/recognition` | ● | ● | ● | ● | ● | ● | ● | ● |
| Settings | `#/settings` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |
| Help | `#/help` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |

Admin: 31 sidebar items; lands on Overview
PM: 28 sidebar items; lands on Overview
HM: 27 sidebar items; lands on Overview
Nurse: 25 sidebar items; lands on Overview
HR: 9 sidebar items; lands on Overview
Auditor: 22 sidebar items; lands on Overview
DSP: 14 sidebar items; lands on Individuals
Platform: 33 sidebar items; lands on Overview

No role could open a page by URL that its sidebar doesn't offer. The only exceptions are Settings and Help (bottom bar, every role) and the Requirement category views (filters of Requirements).

## Page-by-page checklist (final run, fixed build)

| Check | Result |
| --- | --- |
| Every sidebar item opens its own page, with the active state and breadcrumb correct, for all 9 accounts | ✅ 0 problems (Admin 31, Platform 33, PM 28, HM 27, Nurse 25, Auditor 22, DSP 14, HR 9 items) |
| No error screen, blank page or uncaught page error on any sidebar page or direct URL | ✅ 0 for all 9 accounts |
| Direct URL to a refused page redirects to the role's home page, and the address bar updates | ✅ (DSP: `#/overview`, `#/activity`, `#/staff`, `#Audit%20center`, `#/roles`, `#/platform`, `#/scheduling`) |
| Back and Forward move between pages | ✅ all 9 accounts (before the fix: Back left the app) |
| Site → chart: the address carries the ids, reload keeps the person, Back walks up chart → site → sites | ✅ |
| A pasted chart link for an Individual outside the user's homes | ✅ lands on their Individuals list (HM opened only Willow House's people) |
| Old label bookmark | ✅ opens and settles on the new address |
| Every hard-coded in-app link target is a real page | ✅ 20 of 20 |
| Notification deep links | ✅ resolve to the same pages as before (unit tests) |
| Phone shell: Back steps through screens | ✅ Home → Tasks → People, then Back → Tasks → Home |
| Mobile → desktop switch keeps the screen and the house | ✅ (DSP at Cedar House lands on Cedar House) |
| Sign-out clears the address; the next user lands on their own home page | ✅ |

## Findings fixed in this change

| # | Severity | Finding | Evidence | Fix |
| --- | --- | --- | --- | --- |
| N1 | High | **Browser Back left the app.** Every page change used `history.replaceState`, so the app had a single history entry. | Browser: on the old build, Back after two sidebar clicks went to `about:blank` | Page changes push history entries, and `popstate` restores the page |
| N2 | High | **Charts and sites had no address.** Opening a chart left the URL on the previous page, so reload, Back and a shared link all lost the Individual or the site. Notification links to `/plans/<id>` opened only the Individuals list when followed from the address bar. | Code + browser | `#/plans/<id>` and `#/sites/<id>`, resolved against the user's visible homes |
| N3 | Medium | **Page addresses were sidebar labels** (audit A2): renaming a label broke bookmarks. | Code | One stable slug per page, with label bookmarks redirected |
| N4 | Medium | **Any unknown hash was read as a page.** `#Individual chart` or `#Site detail` rendered a blank page, and in-page anchors bounced users to the landing page (the cause behind the batch 34/35 "Open medication board" incident). | Code (`sectionLinks.ts` documents the earlier incidents) | Only real routes change the page. Anchors are left alone. |
| N5 | Medium | **The chart's Back always went to the Individuals list**, even when the chart was opened from a site, Appointments or Intake. | Browser | Back returns to where the chart was opened and says where ("Back to Willow House") |
| N6 | Medium | **The breadcrumb was hard-coded** to "Programs › <page>" on every page. Site detail showed "Site detail", the chart showed "Individual chart", and nothing was clickable. | Browser | The trail names the real sidebar section and links up: Sites & programs › Willow House › Reese Lang |
| N7 | Medium | **Phone shell: Back and the Android hardware Back button exited the app** from any screen. | Code + browser | Each shell screen gets a history entry |
| N8 | Low | **The mobile→desktop switch with no home picked** sent the user to Overview. DSPs can't open Overview, so the switch did nothing and the previous page stayed. | Code | Falls back to the role's home page |
| N9 | Low | A refused URL stayed in the address bar, and the first page after sign-in had no address. | Browser sweep | Address replaced with the page actually shown |

## Open items that need a product decision (not changed)

1. **Sidebar consolidation (U1).** Administrators see 31 items in four groups, and the groups mix domains: "Programs" holds Staff and Roles; "Compliance" holds AI settings. Pages overlap:
   - Audit center / Audit Me / QA Review / Report Library / Activity log
   - Documents / Document upload / Review queue / Extraction review
   - Weekly checklist (HM) / Checklist assignments (PM): two role views of one feature
   - Supply forecast / Medication orders

   The 30 Nov audit proposed 8 sections and asked for approval. Now that every page has a stable address, regrouping or merging pages into tabs can redirect old addresses without breaking anything.
2. **Charts are keyed by name internally.** `openPersonChart(name)` and the chart lookup use the Individual's name, so two Individuals with the same name in one user's scope would open the same chart. Addresses already use the id; the in-app state should too.
3. **In-page tabs have no address.** Site detail tabs, chart sections and Employee Hub tabs reset to the first tab on reload or Back.
4. **Role home pages (U4).** HR lands on a thin Overview, and every role except the DSP lands on Overview. HR can open Sites & programs (`pageVisible` returns true for everyone) while Individuals is hidden. Confirm that's intended.
5. **Desktop and mobile are two implementations (U5).** MAR, ISP, consents, spending and House Card each exist twice. This is a separate project.
