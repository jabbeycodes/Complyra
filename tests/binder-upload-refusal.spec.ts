import { test, expect, type Page } from "./fixtures";

/**
 * F-720-3: the binder is long, so a refusal written above it was never seen.
 * A file of the wrong kind is refused in any demo build, through the same path
 * the shared demo's own refusal takes.
 */
async function openBinder(page: Page) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ timeout: 3_000 }).then(() => page.keyboard.press("Escape")).catch(() => undefined);
  await page.evaluate(() => void (location.hash = "#/hub/binder"));
}

for (const size of [{ width: 360, height: 640 }, { width: 1440, height: 900 }]) {
  test(`a refused binder upload is said beside its row at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    await openBinder(page);
    const row = page.locator(".binder-section .hub-list-item").filter({ hasText: "Form I-9 and its identity documents" });
    await row.scrollIntoViewIfNeeded();
    await row.locator('input[type="file"]').setInputFiles({ name: "i9.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
    const refusal = row.getByRole("alert");
    await expect(refusal).toBeVisible();
    await expect(refusal).toBeInViewport({ ratio: 0.95 });
    await expect(page.getByRole("region", { name: "New hire binder" }).getByRole("alert")).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/binder-refusal-${size.width}.png` });
  });
}
