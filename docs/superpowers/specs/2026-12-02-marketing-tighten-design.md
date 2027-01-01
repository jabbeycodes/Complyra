# Marketing homepage: fix and tighten

Date: 2 Dec 2026. Status: **approved**. Branch: `feature/marketing-tighten`, from `main`.

## Why
Use what we learned from taste-skill, jakubkrehel/skills and stitch-skills to make complyrer.com
more believable, shorter and easier to act on. Assumed goal (not yet stated by the founder):
a provider understands the product quickly and requests a demo.

## Goals
- Every claim matches what the product does today.
- About 9 phone screens (now 16.5) and 7 desktop screens (now 11).
- Real product screens instead of a mock-up.
- A demo request is never silently lost because the visitor has no email app.
- No text under 12px; works by keyboard; no sideways scroll at 320px.

## Not in scope
New brand, fonts or colours. Stock photos. App changes. Fixing the DMH score itself (audit C1).
Legal page wording. A server that receives the form (see Decisions).

## Never
Show real Individuals or staff, use "client" or "patient", or imply HIPAA compliance.

## The page, in order
1. **Opening.** Same headline and paper-to-record animation, cut from 270vh to about 170vh on
   desktop and 130vh on phone. Headline is visible without JavaScript. The floating phone button
   appears only after the hero button scrolls away.
2. **Three outcomes.** Kept; stays a compact row.
3. **See it working.** Replaces the mock-up and most of the feature wall. Four real screens from the
   Evergreen demo: dashboard, Individual chart, phone MAR, scheduling. One sentence each.
   Labelled "Evergreen demo data". Fixed image sizes, so nothing jumps while loading.
   The dashboard picture must not show the DMH readiness percentage until C1 is fixed.
4. **From document to proof.** The five steps stay; the tag cloud goes (repeats section 6).
5. **Missouri DMH.** Reworded (below). The self-check stays, collapsed on phones.
6. **Everything it does.** One line per group; full list behind "See everything it does".
   The list stays in the HTML, so search engines and Ctrl+F can find it.
7. **Film.** Moves below the product screens; "Watch the film" still links to it.
8. **Book a demo.**

## Readiness wording
- Intro: "DMH doesn't grade your intentions. It grades your proof. ComplyRer keeps training,
  certificates, delegations, drill logs, medication counts and signed checklists in one place,
  so you can see what's missing or expiring while there's still time to fix it."
- "14-point / DMH readiness checklist" becomes "DMH checklist / Based on 9 CSR 45-5.060.
  See which items have been evaluated and which haven't."
- "Corrections to closure" drops "on the DMH clock"; the app is not yet given the survey and
  plan-of-correction dates that clock needs.
- Hero illustration: "87% audit-ready" becomes "2 of 5 complete" plus "3 things to fix",
  which matches the five rows drawn under it.
- The stronger claim returns when C1 is done.

## Demo form
Keep the email draft. After pressing the button, also show the prepared request with
"Copy request" and the address info@complyrer.com, so it works with no email app.
The status never says the request was sent.

## Film
Re-encode at 1280x720 to about 8-10 MB, `preload="none"`. Add captions (.vtt) from the film's
own narration, checked by ear. Check that the film makes no claim removed above; if it does,
report it rather than cutting the film.
The live host answers a partial-download request with 200, not 206. Test playback and skipping on
an iPhone before deploy; if it fails, choose film hosting separately.

## Build notes
- Stays plain HTML/CSS/JS in `marketing/`. No new dependencies or outside origins; CSP unchanged.
- Put the live-only files (film, poster, share image) in the repo, so a deploy cannot lose them.
- Screenshots come from the local demo build, as WebP with stated sizes.
- `sitemap.xml` is in the repo but missing live; include it in the next upload.

## Checks
Update `tests/marketing.spec.ts`: form fallback and copy button, headline without JavaScript,
no sideways scroll at 320/390/768/1440, no text under 12px, alt text on every product picture,
removed claims do not return, reduced motion. Existing legal-page tests still pass.
Review screenshots at 390 and 1440 before handover.

## Approaches
- **A. Fix and tighten (chosen).** Keeps what works; screenshots need refreshing over time.
- B. Full redesign. Slower; discards a new homepage; photo and privacy questions.
- C. Trust and lead fixes only. Fastest; page stays long.

## Decisions I made, for you to check
- Form: no server for now. No email-sending code exists in the repo's edge functions, and a public
  form endpoint needs spam protection and a privacy review. Best as a separate change.
- DMH percentage is kept off the page until C1 is fixed.
- Film moves below the product screens.
- Deploying to complyrer.com is separate and needs your go-ahead.

## Left to the builder
Exact spacing, crops, final one-sentence captions, and encode settings within the limits above.
