// Real clock: the fixtures' fake one hides the browser's navigation entries,
// which the app reads to tell a reload from a followed link.
import { test, expect } from "@playwright/test";
import { COMPLYRER_LOCKUP_PNG_DATA_URL } from "../src/brand/complyrerLockup";

test("phone header shows a wide agency logo clear of the buttons", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Upload agency logo").setInputFiles({
    name: "wide.png",
    mimeType: "image/png",
    buffer: Buffer.from(COMPLYRER_LOCKUP_PNG_DATA_URL.split(",")[1], "base64"),
  });
  await expect(page.getByRole("status").filter({ hasText: "Agency logo saved" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  const logo = page.locator(".msh-brand .agency-mark img");
  await expect(logo).toBeVisible({ timeout: 20_000 });
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const mark = (await page.locator(".msh-brand .agency-mark").boundingBox())!;
    const actions = (await page.locator(".msh-header-actions").boundingBox())!;
    expect(mark.x + mark.width, `at ${width}`).toBeLessThanOrEqual(actions.x);
    await page.screenshot({ path: `${process.env.LOGO_DIR ?? test.info().outputDir}/logo-${width}.png` });
  }
});
