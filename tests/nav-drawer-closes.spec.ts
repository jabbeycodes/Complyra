import { test, expect, homePickerShown, type Page } from "./fixtures";

/**
 * T835 (sim 2026-12-30): the menu stayed open over the page after the page
 * behind it changed, and had to be closed by hand. Choosing a menu item always
 * closed it; Back, Forward and a followed or typed address did not.
 */
test.setTimeout(90_000);
const SIZES = [
  { name: "320px", viewport: { width: 320, height: 700 }, pick: false },
  { name: "390px", viewport: { width: 390, height: 844 }, pick: false },
  { name: "800px", viewport: { width: 800, height: 900 }, pick: false },
  { name: "Mobile view on a 1280px window", viewport: { width: 1280, height: 800 }, pick: true },
  { name: "Mobile view on a 1920px window", viewport: { width: 1920, height: 1080 }, pick: true },
];

async function signIn(page: Page, pick: boolean) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  if (pick) await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "mobile"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(page.getByRole("heading", { name: "Today at Cedar House" })).toBeVisible();
}
const go = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);
const title = (page: Page, name: string) => page.locator("main").getByRole("heading", { name, exact: true }).first();
const menuButton = (page: Page) => page.getByRole("button", { name: "Open navigation" });

async function openMenu(page: Page) {
  await menuButton(page).click();
  await expect(page.locator(".sidebar.mobile-open")).toBeVisible();
}
/** Closed, nothing left over the page, and the page scrolls again. */
async function expectMenuClosed(page: Page) {
  await expect(menuButton(page)).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".sidebar.mobile-open")).toHaveCount(0);
  await expect(page.locator(".mobile-backdrop")).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveClass(/nav-open/);
}

for (const { name, viewport, pick } of SIZES) {
  test(`${name}: the menu closes whichever way the page changes`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await signIn(page, pick);
    await go(page, "#/staff");
    await expect(title(page, "Staff")).toBeVisible();

    await openMenu(page);
    await page.locator(".sidebar").getByRole("button", { name: "Requirements", exact: true }).click();
    await expect(page).toHaveURL(/#\/requirements$/);
    await expectMenuClosed(page);

    await openMenu(page);
    await page.goBack();
    await expect(page).toHaveURL(/#\/staff$/);
    await expectMenuClosed(page);

    await openMenu(page);
    await page.goForward();
    await expect(page).toHaveURL(/#\/requirements$/);
    await expectMenuClosed(page);

    await openMenu(page);
    await go(page, "#/individuals");
    await expect(title(page, "Individuals")).toBeVisible();
    await expectMenuClosed(page);
  });
}

test("a window widened to the desktop layout is not left locked behind an open menu", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await signIn(page, false);
  await go(page, "#/staff");
  await expect(title(page, "Staff")).toBeVisible();
  await openMenu(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator(".app-shell.mobile-context")).toHaveCount(0);
  await expect(page.locator(".sidebar")).toBeVisible();
  await expect(page.locator(".mobile-backdrop")).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveClass(/nav-open/);
  await page.mouse.move(900, 600);
  await expect(async () => {
    await page.mouse.wheel(0, 400);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  }).toPass({ timeout: 5_000 });
});

test("resizing within the phone layout keeps an open menu open", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await signIn(page, false);
  await go(page, "#/staff");
  await expect(title(page, "Staff")).toBeVisible();
  await openMenu(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await expect(page.locator(".sidebar.mobile-open")).toBeVisible();
});
