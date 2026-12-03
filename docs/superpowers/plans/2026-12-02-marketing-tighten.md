# Marketing Tighten Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make complyrer.com's homepage shorter, accurate, illustrated with real product screens, and safe for visitors with no email app.

**Architecture:** Edit the one static page, `marketing/index.html`; add its media beside it. The app host serves the same page at `/site`, so `vite.config.ts` must publish the new pictures there too. The film stays off the app host and out of the native app bundle.

**Tech Stack:** Plain HTML/CSS/JS, Playwright, ffmpeg, whisper (captions draft only).

**Spec:** [2026-12-02-marketing-tighten-design.md](../specs/2026-12-02-marketing-tighten-design.md)

## Global Constraints

- Node 22 (`~/.nvm/versions/node/v22.22.0/bin` first on PATH). Run `npm ci` in the worktree.
- No new dependencies or outside origins. CSP files unchanged.
- "Individual", never "client" or "patient". No HIPAA-compliance implication. Evergreen demo data only.
- No text under 12px. No sideways scroll at 320, 390, 768, 1440.
- Targets: at most 9.5 screens at 390x844, 7.5 at 1440x900 (film and details collapsed as loaded).
- Form address `info@complyrer.com`; the status never says the request was sent.
- **No commits, push or deploy without the founder's go-ahead.** Commit steps are left out on purpose. Run `/verify` before any approved commit of page code.

## Review Focus

1. Clipboard refused or missing: the request text stays visible and selectable, and the status says to select and copy it. (Task 4)
2. Film missing on the app host's `/site`: the frame shows a link to `https://complyrer.com/#film`, not a dead player. (Task 3)
3. JavaScript off: headline, finished record, self-check, feature list, pictures and email address are all usable. (Tasks 2, 3, 4)
4. A quote, `&`, `<` or line break in a form value: shown as text in the prepared request, never as markup. (Task 4)
5. Reduced motion or a phone in landscape: no blank tall gap where the animation was. (Task 2)

## Files

| File | Responsibility |
|---|---|
| `marketing/index.html` | The page |
| `marketing/img/{dashboard,chart,mar-phone,scheduling}.webp` | Demo screens |
| `marketing/film.mp4`, `film.vtt`, `film-poster.jpg`, `og-image.png` | Film set and share image |
| `scripts/serve-marketing.mjs` | Add webp, mp4, vtt, jpg, png types |
| `vite.config.ts` | Publish `/img/*.webp` and `/film-poster.jpg` on the app host |
| `tests/marketing.spec.ts` | All browser checks below |

---

### Task 1: Media

**Produces:** the media files above; `marketing/img/*.webp` at desktop 1600x1000 and phone 780x1688.

- [ ] Download `film-poster.jpg` and `og-image.png` from complyrer.com, and use the saved live `film.mp4` as the source. View both pictures and the film's frames for removed claims.
- [ ] Encode: `ffmpeg -i film.mp4 -vf scale=1280:720 -c:v libx264 -preset slow -crf 25 -c:a aac -b:a 96k -movflags +faststart marketing/film.mp4`. Adjust `crf` until 8-10 MB; if it lands below 8 MB with clean text, keep it.
- [ ] Draft captions with whisper from the film audio, then correct against the narration and spell names ("ComplyRer", "PCSP", "DMH"). Save `marketing/film.vtt`. Record that a person still has to check it by ear.
- [ ] List every film line or on-screen figure that repeats a removed claim, for the handover report.
- [ ] Capture from the demo build with Playwright (clock fixed as in `tests/fixtures.ts`): dashboard (region without DMH percentage), Individual chart, scheduling at 1600x1000; phone MAR at 390x844, scale 2. Convert to WebP. Local ffmpeg has no WebP encoder confirmed: use it if present, else Chromium `canvas.toBlob("image/webp", .85)`.
- [ ] View each picture. Pass: no DMH percentage, no real names, text readable, each file under 200 KB.
- [ ] Add MIME types to `serve-marketing.mjs`: `.webp image/webp`, `.mp4 video/mp4`, `.vtt text/vtt; charset=utf-8`, `.jpg image/jpeg`, `.png image/png`.
- [ ] Run `node scripts/serve-marketing.mjs`; `curl -sI` each file returns 200 and that type.

### Task 2: Opening, wording and text size

**Produces:** `#top`, `.mobile-cta.away`, `.record-score [data-score]`, page rules used by later tasks.

- [ ] Add failing tests:

```ts
test("removed claims stay removed", async ({ page }) => {
  await page.goto(`${marketing}/`);
  const html = await page.content();
  for (const claim of ["14-point", "DMH clock", "87%", "87 percent", "live evidence", "Audit-ready</b>"])
    expect(html).not.toContain(claim);
  await expect(page.locator("#missouri")).toContainText("Based on 9 CSR 45-5.060");
});
test("headline and finished record work without JavaScript", async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const p = await ctx.newPage();
  await p.goto(`${marketing}/`);
  await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(p.locator("[data-score]")).toHaveText("2 of 5");
  await expect(p.locator(".scene")).toHaveCSS("position", "relative");
  expect((await p.locator(".scene").boundingBox())!.height).toBeLessThan(900);
  await ctx.close();
});
test("phone button appears only after the hero button scrolls away", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${marketing}/`);
  await expect(page.locator(".mobile-cta")).toHaveClass(/away/);
  await page.locator("#paperless").scrollIntoViewIfNeeded();
  await expect(page.locator(".mobile-cta")).not.toHaveClass(/away/);
});
for (const width of [320, 390, 768, 1440])
  test(`fits ${width}px with readable text`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${marketing}/`);
    const r = await page.evaluate(() => ({
      over: document.documentElement.scrollWidth - innerWidth,
      small: [...document.querySelectorAll("body *")].filter((e) =>
        [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) &&
        !["SCRIPT", "STYLE"].includes(e.tagName) && parseFloat(getComputedStyle(e).fontSize) < 12,
      ).map((e) => e.textContent!.trim().slice(0, 40)),
    }));
    expect(r.over).toBeLessThanOrEqual(0);
    expect(r.small).toEqual([]);
  });
```

- [ ] Add a reduced-motion test: `.scene` height under 900 at 390x844 and 844x390, and `[data-score]` reads "2 of 5".
- [ ] Run `npx playwright test tests/marketing.spec.ts`. New tests fail.
- [ ] Opening: score counts complete rows as `${n} of 5` ("2 of 5" at the end), label "complete", `[data-fixes]` "3 things to fix". Scene 170vh desktop, 130vh phone, applied only under `html.motion`; without it, auto. Remove the word animation's hidden start unless `.motion`. Update the stage's aria-label to match.
- [ ] `.mobile-cta` starts `away`; visible only when the hero primary button has left the top of the screen and `#contact` has not arrived.
- [ ] Use the spec's "Readiness wording" verbatim in `#missouri`. Raise every font under 12px to at least `.75rem`; drop sample text that no longer fits. Self-check copy loses "against live evidence" and "evidence behind every point".
- [ ] Run the spec; Task 2 tests pass.

### Task 3: Product screens, order and film

**Consumes:** Task 1 files. **Produces:** section order `top, outcomes, readiness, paperless, missouri, platform, film, contact`.

- [ ] Add failing tests:

```ts
test("product screens are labelled, sized and described", async ({ page }) => {
  await page.goto(`${marketing}/`);
  const shots = page.locator("#readiness img");
  await expect(shots).toHaveCount(4);
  for (const img of await shots.all()) {
    expect((await img.getAttribute("alt"))!.length).toBeGreaterThan(20);
    expect(await img.getAttribute("width")).toBeTruthy();
    expect(await img.getAttribute("height")).toBeTruthy();
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  }
  await expect(page.locator("#readiness")).toContainText("Evergreen demo data");
});
test("sections come in the agreed order", async ({ page }) => {
  await page.goto(`${marketing}/`);
  expect(await page.locator("main > section").evaluateAll((s) => s.map((e) => e.id)))
    .toEqual(["top", "readiness", "paperless", "missouri", "platform", "film", "contact"]);
});
test("the full feature list opens from one button", async ({ page }) => {
  await page.goto(`${marketing}/`);
  await expect(page.getByText("Payroll export: Paycor, ADP, Gusto")).toBeHidden();
  await page.getByText("See everything it does").click();
  await expect(page.getByText("Payroll export: Paycor, ADP, Gusto")).toBeVisible();
});
test("film loads nothing until played and has captions", async ({ page }) => {
  await page.goto(`${marketing}/`);
  await expect(page.locator("video")).toHaveAttribute("preload", "none");
  await expect(page.locator('video track[kind="captions"][srclang="en"]')).toHaveAttribute("src", "/film.vtt");
});
test("page length stays within the agreed limits", async ({ page }) => {
  for (const [width, height, max] of [[390, 844, 9.5], [1440, 900, 7.5]]) {
    await page.setViewportSize({ width, height });
    await page.goto(`${marketing}/`);
    expect(await page.evaluate(() => document.documentElement.scrollHeight / innerHeight)).toBeLessThanOrEqual(max);
  }
});
```

- [ ] Add app-host tests at `${app}/site`: first picture's `naturalWidth` > 0; after play fails, `.film-missing` link to `https://complyrer.com/#film` is visible.
- [ ] Run; they fail.
- [ ] Replace the mock-up with four `<figure>`s (`loading="lazy"`, one sentence each). Delete its CSS and tab script, and the "What it tracks" tag cloud.
- [ ] Feature list: four one-line groups, then one `<details>` with summary "See everything it does" holding all existing items.
- [ ] Self-check becomes `<details>`; open on desktop by script, closed on phones; usable without JavaScript.
- [ ] Move the film below the list, with the track. On video `error`, hide it and show `.film-missing`.
- [ ] `vite.config.ts`: add the four pictures and the poster to `MARKETING_PAGES`; read as bytes and set the content type by extension, in both dev and preview.
- [ ] Run; Task 3 tests pass.

### Task 4: Demo form fallback

**Produces:** `#form-prepared`, `#prepared-text` (readonly textarea), `#copy-request`.

- [ ] Add failing tests: after submitting, `#prepared-text` holds the four lines plus subject and `info@complyrer.com` is visible; "Copy request" puts exactly that text on the clipboard (grant permissions) and the status reads "Request copied. Paste it into an email to info@complyrer.com."; with `navigator.clipboard` rejecting, the textarea is focused and fully selected and the status reads "Select the text above and copy it."; an agency named `A & "B" <b>x</b>` appears literally; status never matches `/\bsent\b/i`; with JavaScript off, `#contact` shows a `mailto:info@complyrer.com` link.
- [ ] Run; they fail. The existing exact status test must keep passing.
- [ ] Build it. Set the text with `.value`, never `innerHTML`. Reveal `#form-prepared` before opening the email draft.
- [ ] Run the whole spec; all pass.

### Task 5: Review and handover

- [ ] `npm run build` (demo env), `npm test`, `npx playwright test tests/marketing.spec.ts`: all pass.
- [ ] Check `dist/` holds `/img` and no `film.mp4`.
- [ ] Screenshots at 390 and 1440 and 320; keyboard pass (skip link, menu, details, form, copy); console clean.
- [ ] One fresh review of the whole branch (per the chosen method); fix what is real.
- [ ] Report: lengths before/after, film claims found, captions needing an ear check, iPhone film test and `sitemap.xml` upload still owed at deploy.
