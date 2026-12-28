import { test, expect, type Page } from "./fixtures";

/**
 * T778 (simulator, 2026-12-24): on a phone the chart's "Section" button kept
 * saying "MAR" after the reader had scrolled into other cards, a jump had no
 * way back, Sign out was far below the fold of More, and "Not marked" was
 * under 4.5:1 on Paper.
 */
test.setTimeout(120_000);
const ELLIS = "#/plans/00000000-0000-4000-8000-000000000101";

async function signIn(page: Page) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const home = page.getByRole("heading", { name: "Today at Cedar House" });
  const picker = page.getByText("Select your home");
  await expect(home.or(picker).first()).toBeVisible({ timeout: 30_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(home).toBeVisible();
}
const bar = (page: Page) => page.locator(".chart-section-nav");
const label = (page: Page) => bar(page).locator(".section-picker-current strong");
const list = (page: Page) => page.getByRole("dialog", { name: "Chart sections" });
const openChart = async (page: Page) => {
  await page.evaluate((to) => void (location.hash = to), ELLIS);
  await expect(label(page)).toHaveText("Overview", { timeout: 30_000 });
  await expect(page.locator(".mar-card .mar-row").first()).toBeAttached();
  await expect(page.locator("#chart-shift-notes h2")).toHaveText("Shift notes");
  // Opening by address counts as Back/Forward, which holds the page in place
  // until the person touches anything (scrollPlace.ts). Scripted scrolls are
  // not a touch; a key press is.
  await page.keyboard.press("Shift");
};
const jumpTo = async (page: Page, name: string) => {
  await bar(page).getByRole("button", { name: /Sections/ }).click();
  await list(page).getByRole("button", { name, exact: true }).click();
  await expect(list(page)).toHaveCount(0);
};
/** Puts a card's top just under the bar, with no wheel, touch or key. */
const scrollInto = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => {
    const under = document.querySelector(".chart-section-nav")!.getBoundingClientRect().bottom;
    window.scrollBy({ top: el.getBoundingClientRect().top - under + 8, behavior: "instant" });
  });

for (const width of [320, 360, 390]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("the label names the card under the bar, wherever the chart is scrolled", async ({ page }) => {
      await signIn(page);
      await openChart(page);
      // After a pick, and by a scroll that is neither wheel, touch nor key.
      await jumpTo(page, "MAR");
      await expect(label(page)).toHaveText("MAR");
      for (const [selector, name] of [
        [".alone-time-card", "Alone time"],
        ["#chart-staff", "Staff"],
        ["#chart-shift-notes", "Shift notes"],
        [".menu-card", "Menu"],
        ["#chart-documents", "Documents"],
        [".mar-card", "MAR"],
        [".personal-spending", "Spending"],
        ['section[aria-labelledby="equipment-log-heading"]', "Adaptive equipment log"],
        ["#chart-meds", "Medications"],
        [".health-track-widget", "Trackers and logs"],
        ['section[aria-labelledby="med-recon-heading"]', "Reconciliation"],
        ['section[aria-labelledby="med-orders-heading"]', "Medication orders"],
        ["#chart-annuals", "Clinical renewals"],
        ["#chart-readiness", "Chart readiness"],
        [".chart-widget.overview", "Overview"],
      ]) {
        await scrollInto(page, selector);
        await expect(label(page), selector).toHaveText(name);
      }
      // The list always holds, and marks, the card you are in.
      await scrollInto(page, ".alone-time-card");
      await expect(label(page)).toHaveText("Alone time");
      await bar(page).getByRole("button", { name: /Sections/ }).click();
      await expect(list(page).locator('[aria-current="location"]')).toHaveText(/^Alone time\s*You are here$/);
    });

    test("a jump lands on its section, stays named through a small scroll, and goes back", async ({ page }) => {
      await signIn(page);
      await openChart(page);
      await expect(bar(page).getByRole("button", { name: /^Back to/ })).toHaveCount(0);
      await scrollInto(page, "#chart-meds");
      await page.evaluate(() => window.scrollBy({ top: 700, behavior: "instant" }));
      await expect(label(page)).toHaveText("Medications");
      const place = () =>
        page.locator("#chart-meds").evaluate((el) => Math.round(el.getBoundingClientRect().top));
      const from = await place();

      await jumpTo(page, "MAR");
      await expect(page.locator(".mar-card h2").first()).toBeInViewport({ ratio: 1 });
      const heading = (await page.locator(".mar-card h2").first().boundingBox())!;
      const under = (await bar(page).boundingBox())!;
      expect(heading.y).toBeGreaterThanOrEqual(under.y + under.height);
      // The whole card, not only its heading: at 320px the bar is a row shorter
      // for "MAR" than for "Medications", and that used to pull it under.
      const card = (await page.locator(".mar-card").first().boundingBox())!;
      expect(card.y).toBeGreaterThanOrEqual(under.y + under.height);
      // And close under it, so the section above is not still what shows.
      expect(card.y - under.y - under.height).toBeLessThanOrEqual(60);
      // The first touch after a jump used to rename the section to the one above.
      await page.mouse.move(width / 2, 600);
      await page.mouse.wheel(0, 6);
      await page.waitForTimeout(200);
      await expect(label(page)).toHaveText("MAR");

      const back = bar(page).getByRole("button", { name: "Back to Medications" });
      const box = (await back.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(48);
      expect(box.height).toBeGreaterThanOrEqual(48);
      // One row, nothing cut or past the edge.
      expect(under.height).toBeLessThan(90);
      const picker = (await bar(page).getByRole("button", { name: /Sections/ }).boundingBox())!;
      expect(picker.x).toBeGreaterThanOrEqual(box.x + box.width);
      expect(picker.x + picker.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

      await back.click();
      await expect(label(page)).toHaveText("Medications");
      expect(Math.abs((await place()) - from)).toBeLessThanOrEqual(2);
      await expect(back).toHaveCount(0);
      await expect(page.locator("#chart-meds h2").first()).toBeFocused();
    });

    test("Sign out is on screen as soon as More opens, and stays there", async ({ page }) => {
      await signIn(page);
      await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "More" });
      const out = sheet.getByRole("button", { name: /^Sign out/ });
      await expect(out).toBeInViewport({ ratio: 1 });
      expect((await out.boundingBox())!.height).toBeGreaterThanOrEqual(48);
      // Pinned to the sheet's very edge: no row shows through below it.
      const gap = () =>
        out.evaluate((el) => {
          const foot = el.parentElement!.getBoundingClientRect();
          return Math.abs(el.closest(".msh-sheet")!.getBoundingClientRect().bottom - foot.bottom);
        });
      await expect.poll(gap).toBeLessThanOrEqual(1);
      // Every other row can still be brought clear of it.
      const last = sheet.getByRole("button", { name: /^Desktop view/ });
      await sheet.locator(".msh-sheet-body").evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: "instant" }));
      await expect(out).toBeInViewport({ ratio: 1 });
      const row = (await last.boundingBox())!;
      expect(row.y + row.height).toBeLessThanOrEqual((await out.boundingBox())!.y);
      await out.click();
      await expect(page.getByLabel("Provider code")).toBeVisible();
    });

    test("the MAR's quiet text and the header count reach 4.5:1, even on Paper", async ({ page }) => {
      await signIn(page);
      await openChart(page);
      await expect(page.locator(".mar-status-open").first()).toHaveText("Not marked");
      const ratios = await page.evaluate(() => {
        const rgb = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).map(Number);
        const light = (value: string) => {
          const [r, g, b] = rgb(value).map((v) => {
            const s = v / 255;
            return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const ratio = (a: string, b: string) => {
          const [low, high] = [light(a), light(b)].sort((x, y) => x - y);
          return (high + 0.05) / (low + 0.05);
        };
        const paper = "rgb(232, 220, 200)";
        const out: Record<string, number> = {};
        for (const selector of [".mar-status-open", ".mar-row .muted", ".mar-daynav-label", ".mar-daynav-label .muted", ".mar-help"]) {
          for (const el of document.querySelectorAll(`.mar-card ${selector}`)) {
            out[selector] = Math.min(out[selector] ?? 99, ratio(getComputedStyle(el).color, paper));
          }
        }
        const badge = getComputedStyle(document.querySelector(".notif-badge")!);
        out.badge = ratio(badge.color, badge.backgroundColor);
        return out;
      });
      expect(Object.keys(ratios)).toEqual(expect.arrayContaining([".mar-status-open", ".mar-row .muted", "badge"]));
      for (const [what, value] of Object.entries(ratios)) expect(value, what).toBeGreaterThanOrEqual(4.5);
    });
  });
}
