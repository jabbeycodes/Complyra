import { test as realClock } from "@playwright/test";
import { test, expect, type Page } from "./fixtures";

/**
 * T735–T738 (partner retest of #548, 2026-12-23): More stays marked on the
 * pages it opens, a slow reload keeps the place on My Tasks, and everything in
 * the mobile view (dialogs, the menu, the collapsed navigation, the page's own
 * columns) keeps to the mobile column at any window width.
 */
test.setTimeout(120_000);
const CEDAR = "#/sites/00000000-0000-4000-8000-000000000011";
const ELLIS = "#/plans/00000000-0000-4000-8000-000000000101";
const SIZES = [
  { name: "390px", viewport: { width: 390, height: 844 }, pick: false },
  { name: "727px", viewport: { width: 727, height: 900 }, pick: false },
  { name: "Mobile view on a 1280px window", viewport: { width: 1280, height: 800 }, pick: true },
];

async function signIn(page: Page, pick = false) {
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
}
const dock = (page: Page) => page.getByRole("navigation", { name: "Mobile" });
const openMore = async (page: Page, tile: string) => {
  await dock(page).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: new RegExp(`^${tile}`) }).click();
};
const go = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);
/** Left and right edges of the page column (the window's own up to 760px). */
const column = async (page: Page) => {
  const width = page.viewportSize()!.width;
  const left = Math.max(0, (width - 760) / 2);
  return { left, right: width - left };
};
/** How many columns the first visible match lays its children in. */
const columns = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);

for (const { name, viewport, pick } of SIZES) {
  test.describe(name, () => {
    test.use({ viewport });

    test("T735: More stays marked on Documents and the Binder Board", async ({ page }) => {
      await signIn(page, pick);
      const marked = dock(page).locator('[aria-current="page"]');
      await openMore(page, "Documents");
      await expect(page.getByRole("heading", { name: "Documents", exact: true }).first()).toBeVisible();
      await expect(marked).toHaveAttribute("aria-label", "More");
      await openMore(page, "Binder Board");
      await expect(page.getByRole("tab", { name: "Binder Board" })).toHaveAttribute("aria-selected", "true");
      await expect(marked).toHaveAttribute("aria-label", "More");
    });

    test("T737: a report preview stays inside the mobile column", async ({ page }) => {
      await signIn(page, pick);
      await openMore(page, "Report Library");
      await page.locator(".msh-main .msh-row", { hasText: /emergency sheet/i }).first().click();
      await page.getByRole("button", { name: "Preview", exact: true }).click();
      const dialog = page.locator(".modal");
      await expect(dialog.getByRole("button", { name: "Download" })).toBeVisible();
      const box = (await dialog.boundingBox())!;
      const { left, right } = await column(page);
      expect(box.x).toBeGreaterThanOrEqual(left);
      expect(box.x + box.width).toBeLessThanOrEqual(right);
    });

    test("T738: the collapsed navigation, the menu and Home work inside the column", async ({ page }) => {
      await signIn(page, pick);
      const { left, right } = await column(page);
      for (const hash of ["#/dashboard", CEDAR, ELLIS, "#/hub/binder-board"]) {
        await go(page, hash);
        await expect(page.locator("main :is(.dash-kpis, .site-hero, .chart-section-nav, .binder-stat-grid)").first()).toBeVisible({ timeout: 20_000 });
        await page.mouse.move(viewport.width / 2, viewport.height / 2);
        const bar = page.locator(".msh-bottomnav-remnant");
        await expect(async () => {
          await page.mouse.wheel(0, 200);
          await expect(bar).toBeVisible({ timeout: 500 });
        }).toPass();
        const barBox = (await bar.boundingBox())!;
        expect([barBox.x, barBox.x + barBox.width]).toEqual([left, right]);

        await page.getByRole("button", { name: "Open navigation" }).click();
        const menu = page.locator(".sidebar");
        await expect.poll(async () => Math.round((await menu.boundingBox())!.x)).toBe(left);
        await menu.getByRole("button", { name: "Close navigation" }).click();
        await expect(page.getByRole("button", { name: "Open navigation" })).toHaveAttribute("aria-expanded", "false");
        await page.getByRole("button", { name: "Back to mobile home" }).click();
        await expect(page.getByRole("heading", { name: "Today at Cedar House" })).toBeVisible();
      }
    });

    test("T738: the Dashboard, a house, a chart and the Binder keep their phone columns", async ({ page }) => {
      await signIn(page, pick);
      await go(page, "#/dashboard");
      await expect(page.locator(".score-card-row").first()).toBeVisible();
      expect(await columns(page, ".dash-kpis")).toBe(2);
      expect(await columns(page, ".score-card-row")).toBe(1);
      await go(page, CEDAR);
      await expect(page.locator(".site-hero-kpis").first()).toBeVisible();
      expect(await columns(page, ".site-hero-kpis")).toBe(2);
      await go(page, ELLIS);
      await expect(page.locator(".overview-identity-lines").first()).toBeVisible({ timeout: 20_000 });
      for (const grid of [".overview-identity-lines", ".overview-care-needs", ".ps-form-grid"])
        expect(await columns(page, grid), grid).toBe(1);
      await go(page, "#/hub/binder-board");
      await expect(page.locator(".binder-stat-grid")).toBeVisible();
      expect(await columns(page, ".binder-stat-grid")).toBe(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  });
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test("T738: the desktop layout keeps its docked menu and its columns", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Provider code").fill("EVERGREEN-MO");
    await page.getByLabel("Username").fill("sarah.mitchell");
    await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator(".sidebar")).toBeInViewport({ timeout: 30_000 });
    await go(page, "#/dashboard");
    await expect(page.locator(".dash-kpis")).toBeVisible();
    expect(await columns(page, ".dash-kpis")).toBe(5);
    await expect(dock(page)).toHaveCount(0);
  });
});

for (const { name, viewport } of SIZES.slice(0, 2)) {
  // Real clock: the page reads that it was reloaded from performance, and the
  // wait has to be longer than the 6 s after which the place used to be lost.
  realClock.describe(`slow reload, ${name}`, () => {
    realClock.use({ viewport });
    realClock("T736: My Tasks comes back where it was", async ({ page }) => {
      await signIn(page);
      await dock(page).getByRole("button", { name: "Tasks", exact: true }).click();
      await expect(page.getByText("Your due and priority work")).toBeVisible();
      const scrollY = () => page.evaluate(() => Math.round(window.scrollY));
      let left = 0;
      await expect(async () => {
        await page.evaluate(() => window.scrollTo({ top: 150, behavior: "instant" }));
        left = await scrollY();
        expect(left).toBeGreaterThan(100);
      }).toPass();
      await page.waitForTimeout(100);
      // The page stays short for 8 s, as it does while a workspace loads.
      await page.addInitScript(() => {
        const short = new CSSStyleSheet();
        short.replaceSync("#root { height: 200px !important; overflow: hidden !important; }");
        document.adoptedStyleSheets = [short];
        setTimeout(() => (document.adoptedStyleSheets = []), 8000);
      });
      await page.reload();
      await page.waitForTimeout(8000);
      await expect.poll(scrollY).toBe(left);
      // The place is the person's again as soon as they scroll.
      await page.mouse.move(viewport.width / 2, viewport.height / 2);
      await page.mouse.wheel(0, -100);
      await expect.poll(scrollY).toBeLessThan(left);
    });
  });
}
