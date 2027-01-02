/** Issue #98 — from the Overview to a house, and from any number to what is behind it. */
import { test, expect, type Page } from "./fixtures";

async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("dialog", { name: "Interactive demo tour" }).waitFor({ state: "visible", timeout: 3_000 }).catch(() => undefined);
  await page.keyboard.press("Escape");
}

for (const width of [1280, 390]) {
  test(`compare houses, open one and see what is behind a check at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page);
    await page.getByRole("button", { name: "Compare houses this month" }).click();
    const compare = page.getByRole("region", { name: "Compare houses" });
    await expect(compare.getByText("Houses that need attention are first.")).toBeVisible({ timeout: 15_000 });
    const tiles = compare.locator("button.house-check");
    expect(await tiles.count()).toBeGreaterThan(6);
    for (const box of await tiles.evaluateAll((all) => all.map((el) => ({ h: el.getBoundingClientRect().height, over: el.scrollWidth - el.clientWidth })))) {
      expect(box.h).toBeGreaterThanOrEqual(48);
      expect(box.over).toBeLessThanOrEqual(0);
    }
    if (process.env.WALKTHROUGH_DIR) await compare.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/house-compare-${width}.png` });

    const open = compare.locator(".house-compare-head .text-button").first();
    await open.click();
    const checks = page.getByRole("region", { name: "House checks" });
    await expect(checks).toBeVisible();
    await expect(checks.getByText("Loading")).toHaveCount(0);
    if (process.env.WALKTHROUGH_DIR) await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/house-page-${width}.png`, fullPage: true });

    const drills = checks.getByRole("button", { name: /drills/i });
    await drills.click();
    const panel = page.getByRole("dialog");
    await expect(panel.getByRole("listitem").first()).toBeVisible();
    if (process.env.WALKTHROUGH_DIR) await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/house-panel-${width}.png` });
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(drills).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}
