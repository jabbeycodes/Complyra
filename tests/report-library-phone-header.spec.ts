import { test, expect, type Page } from "./fixtures";

/**
 * T751, T752 (partner retest of #549, 2026-12-23): in the phone's Report
 * Library the Home button and the page's name are never cut by the bar above
 * them, wherever the page is scrolled, and a report's preview is never wider
 * than the phone view it opened from.
 */
test.setTimeout(120_000);
const SIZES = [
  { name: "390px", viewport: { width: 390, height: 844 }, pick: false },
  { name: "390px in a phone's browser", viewport: { width: 390, height: 664 }, pick: false },
  { name: "a phone on its side", viewport: { width: 844, height: 390 }, pick: true },
  { name: "715px", viewport: { width: 715, height: 900 }, pick: false },
  { name: "730px", viewport: { width: 730, height: 900 }, pick: false },
  { name: "Mobile view on a 1280px window", viewport: { width: 1280, height: 800 }, pick: true },
];

async function openLibrary(page: Page, pick: boolean) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  if (pick) await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "mobile"));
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
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Report Library/ }).click();
  await expect(page.locator(".msh-subheader strong")).toHaveText("Report Library");
}

/** Which of these are not wholly on screen and on top, from edge to edge. */
const covered = (page: Page, selectors: string[]) =>
  page.evaluate(
    (all) =>
      all.filter((selector) => {
        const el = document.querySelector(selector)!;
        const { left, width, top, bottom } = el.getBoundingClientRect();
        return [top + 2, (top + bottom) / 2, bottom - 2].some((y) => {
          const hit = document.elementFromPoint(left + width / 2, y);
          return !hit || !el.contains(hit);
        });
      }),
    selectors,
  );
const HEADER = [".msh-subheader button", ".msh-subheader strong"];

for (const { name, viewport, pick } of SIZES) {
  test.describe(name, () => {
    test.use({ viewport });

    test("T752: Home and the page's name stay whole while the library scrolls", async ({ page }) => {
      await openLibrary(page, pick);
      for (const top of [0, 10, 20, 30, 40, 60, 200, 700]) {
        await page.evaluate((to) => window.scrollTo({ top: to, behavior: "instant" }), top);
        expect(await page.evaluate(() => Math.round(scrollY))).toBe(top);
        expect(await covered(page, HEADER), `scrolled ${top}px`).toEqual([]);
      }

      // An opened report starts below them, with its own heading in view.
      await page.locator(".msh-main .msh-row", { hasText: /emergency sheet/i }).first().click();
      await expect(page.locator(".report-scope-card")).toBeVisible();
      expect(await covered(page, [...HEADER, ".report-scope-head strong", ".report-scope-head button"])).toEqual([]);

      // So does a report reached backwards by keyboard.
      const above = page.locator(".msh-main .msh-row").first();
      await above.focus();
      expect(await covered(page, [...HEADER, ".msh-main .msh-row"])).toEqual([]);

      // And Home still works from down the page.
      await page.evaluate(() => window.scrollTo({ top: 700, behavior: "instant" }));
      await page.locator(".msh-subheader button").click();
      await expect(page.getByRole("heading", { name: "Today at Cedar House" })).toBeVisible();
    });

    test("T751: a report's preview is no wider than the phone view", async ({ page }) => {
      await openLibrary(page, pick);
      await page.locator(".msh-main .msh-row", { hasText: /emergency sheet/i }).first().click();
      await page.getByRole("button", { name: "Preview", exact: true }).click();
      const dialog = page.locator(".modal");
      // The PDF is made in the browser, which takes a while on a busy runner.
      await expect(dialog.getByRole("button", { name: "Download" })).toBeVisible({ timeout: 30_000 });
      const box = (await dialog.boundingBox())!;
      const shell = (await page.locator(".msh-main").boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(shell.x);
      expect(box.x + box.width).toBeLessThanOrEqual(shell.x + shell.width);
    });
  });
}
