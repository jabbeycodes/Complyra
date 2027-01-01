/** Issue #96 — a manager reads the month, writes the summary, signs it, and it stays signed. */
import { test, expect, type Page } from "./fixtures";
test.setTimeout(60_000);
const CHART = "#/plans/00000000-0000-4000-8000-000000000101";

async function openReport(page: Page) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("dialog", { name: "Interactive demo tour" }).waitFor({ state: "visible", timeout: 3_000 }).catch(() => undefined);
  await page.keyboard.press("Escape");
  await page.evaluate((to) => void (location.hash = to), CHART);
  await page.getByRole("button", { name: "Open monthly report" }).click();
  const report = page.getByRole("region", { name: "Monthly report" });
  // The seeded approved plan covers 2026; the default current month may be later.
  await report.getByLabel("Report month").fill("2026-09");
  await expect(report.getByRole("heading", { name: "Data collection monthly summary note" })).toBeVisible({ timeout: 15_000 });
  return report;
}

for (const width of [1280, 390]) {
  test(`write and sign the monthly summary at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const report = await openReport(page);
    const words = report.getByLabel(/Describe the Individual/);
    await words.fill("Practised the community goal each week.");
    // Closing with words not saved asks first.
    await report.getByRole("button", { name: "Close report" }).click();
    const ask = page.getByRole("dialog").or(page.getByRole("alertdialog"));
    await expect(ask).toContainText("Leave without saving the summary?");
    await page.keyboard.press("Escape");
    await expect(ask).toHaveCount(0);
    await expect(words).toHaveValue("Practised the community goal each week.");

    await report.getByRole("button", { name: /^Save/ }).click();
    await report.getByRole("button", { name: /^Sign/ }).click();
    await expect(ask).toContainText("summary?");
    await ask.getByRole("button", { name: /Sign/ }).click();
    await expect(report.getByRole("button", { name: /Re-open/ })).toBeVisible();
    await expect(words).toHaveCount(0);
    await expect(report).toContainText("Practised the community goal each week.");
    if (process.env.WALKTHROUGH_DIR) await report.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/monthly-report-${width}.png` });

    const file = page.waitForEvent("download");
    await report.getByRole("button", { name: /Download/ }).first().click();
    expect((await file).suggestedFilename()).toMatch(/\.pdf$/);

    for (const button of await report.getByRole("button").all()) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}
