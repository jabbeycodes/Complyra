# Page audit and redesign — 2026-12-01

How this was done: the demo build (`VITE_DEMO_MODE=1`, in-browser data,
Evergreen Care, provider code `EVERGREEN-MO`) was signed into as all seven
demo roles. A scripted sweep opened 33 routes per role at 1440×900 and
1024×768 (462 page visits) and recorded sideways scroll, overflow, touch
targets under 44px, headings and page errors. The phone shell was then
used by hand at 375×812 in the visible browser pane. Pages with the
biggest problems were redesigned, rechecked by screenshot and covered
by the existing Playwright specs.

**Sweep result:** no error screens and no page errors on any route for
any role. The redesigns below are on branch `design/consents-workspace`
and split into one PR each.

## Redesigned and verified

| Page | What was wrong | What changed | Verified |
|---|---|---|---|
| Rights & consents | Three separate stacked lists (rights packets, consent packets, consents) per person; you had to read all three to know whether one Individual was covered. Raw packet IDs on screen. "Create a packet" form open by default. | One row per Individual: rights packet, required consents grouped by status, next renewal, signature requests. "Needs action / All", home filter, search. Clicking a row opens a side panel with a suggested next step, the person's consents, rights packet and consent packet (progress line, dates in words, no IDs). Shared `coverageRows` view model with 6 unit tests. | 1440, 1024, side panel, phone width; `consents-register.spec` (signing link flow end to end) |
| Overview | ~4,300px tall. The bottom repeated the Consents page as 12+ list rows. Stat cards read "00", "02". | Consent lists replaced by one line: "4 of 4 Individuals need action · 18 consents missing or lapsed · …" with a button to the page. Plain numbers. Page is ~3,600px. | 1440 screenshot as program manager; `overview-house-coverage`, `overview-export`, `workflows` specs |
| Phone home (DSP) | Compliance shown twice (band + card); a static single-home chip; "Up next" below the fold. | One compliance block with a "Next: … · due …" line; duplicate card and chip removed. | 375×812 in the visible pane; `mobile-shell`, `mobile` specs |
| Appointments | Opened on today's calendar day, usually empty. Filters always open on phones. | Opens on an upcoming-visits list grouped by date; calendar is sticky on the right from 1180px; filters collapse on phones. | 1440 and phone; `mobile-responsive` spec |
| Individuals | Renewal due dates shown as unlabelled date discs. | "Overdue · date" / "Due soon · date", at most three plus "+N more". | 1440; `empty-states` spec |
| Audit Me | Blue/grey palette from another product; sideways scroll at 1024px. | Remapped to the product tokens; cards no longer overflow at 1024. | 1024 screenshot |

## Inspected, findings recorded, not yet redesigned

| Page / area | Finding | Suggested change |
|---|---|---|
| Staff, Requirements, Documents, Review queue, Audit center, Training, Settings, Mileage | Wide tables need sideways scroll at 1024px. | Stack secondary columns into the first cell below 1180px, as Rights & consents now does. |
| Requirements | Tabs and the status select filter the same thing. | Keep the tabs, drop the select. |
| Requirements, Documents | Brown list titles and `.page-heading p` (#9d978d) are low contrast. | Use `--color-ink` / `--color-ink-2`. |
| Overview | Scores still appear in four places: house donuts, Status mix, Agency compliance site cards, stat cards. | Merge into the unified 6-category score (already decided, build step 6). Site cards were kept because admins use them to focus a home; collapsing them broke three specs. |
| Audit Me vs Overview | 68 vs 59% for the same agency. | Same unified score build. |
| Audit Me items | Detail line repeats "Reese Lang · Willow House" twice. | Show it once. |
| Phone shell | Desktop pages opened from tiles sit under three stacked bars (Mobile home, Demo, top bar). Tiles duplicate the bottom nav (My Tasks = Tasks, Individuals = People). House picker avatars show staff initials (SM, JW). Desktop links such as `#/consents` land on "Select home". | Collapse to one return bar; drop duplicate tiles; use a house icon; route deep links after the home is picked. |
| Data model | The "Rights acknowledgement" consent type duplicates the Rights packet. | Fold the rights packet into the annual consent packet. Needs a product decision. |
| CSS | `styles.css` is 9,095 lines with repeated `.page-heading` and `.table-title` rules. | Split per feature as pages are touched. |
| Touch targets | 13–14 controls under 44px on every desktop page (sidebar and top bar). | Raise sidebar items and icon buttons to 44px. |

## Checks run

- `tsc -b`: clean.
- Demo build (`VITE_DEMO_MODE=1 npm run build`): succeeds; only the existing chunk-size warning.
- Unit tests: 2,624 of 2,624 passed on the last run. Two tests are flaky on
  clean `main` too (`houseCardApi.test.ts` "closed month refuses new
  entries" failed 4 of 5 runs there; a toast test fails occasionally).
- Playwright full suite with all five changes combined: 158 passed, 9 skipped, 0 failed.

## Not covered

- Hosted Supabase and its row-level security: only the in-browser demo
  store was used; no real credentials.
- Native iOS/Android apps and real phones; tablet at 768px (it gets the
  phone shell).
- Platform-owner and second-administrator accounts.
- Screen reader testing.
- The pages in the second table above were inspected but not redesigned.
