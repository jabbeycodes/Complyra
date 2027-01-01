import { test, expect, type Page } from "@playwright/test";

/**
 * #404: a DSP reads only the event reports they filed. The house list, the
 * phone list and a colleague's report address all keep to that, and the words
 * on an empty list say whose reports are missing.
 */
test.setTimeout(120_000);
const COLLEAGUES = "ger-showcase-morgan-behavior"; // Taylor Reed's, at the same home
const OWN = "ger-showcase-ellis-fall"; // Alex Morgan's

async function signIn(page: Page, username: string, address = "/") {
  await page.goto(address);
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

async function shot(page: Page, name: string) {
  if (process.env.GER_SHOTS) await page.screenshot({ path: `${process.env.GER_SHOTS}/${name}.png`, fullPage: true });
}

for (const width of [320, 360, 390]) {
  test(`phone ${width}px: a DSP's list holds only their own report`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page, "alex.morgan");
    await expect(page.locator(".msh-main")).toBeVisible({ timeout: 60_000 });
    await page.goto("/#/event-reports");
    const pick = page.locator(".msh-main").getByRole("button", { name: /Cedar House/ });
    const heading = page.getByRole("heading", { name: "Event reports (GER) — Cedar House" });
    await expect(pick.or(heading).first()).toBeVisible();
    if (!(await heading.isVisible())) await pick.click();
    const rows = page.locator(".msh-main .msh-list .msh-row");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Fall");
    await fits(page);
    await shot(page, `phone-list-${width}`);
    await rows.first().click();
    await expect(page.getByText(/slipped getting out of the shower/)).toBeVisible();
    await fits(page);
    await shot(page, `phone-detail-${width}`);
  });

  test(`full page ${width}px: a colleague's report address opens nothing, the DSP's own opens`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page, "alex.morgan", `/#/event-reports/${COLLEAGUES}`);
    await expect(page.getByText("This event report is not available")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/raised her voice/)).toHaveCount(0);
    await fits(page);
    await shot(page, `page-missing-${width}`);
    await page.goto(`/#/event-reports/${OWN}`);
    await expect(page.getByText(/slipped getting out of the shower/).first()).toBeVisible();
    await fits(page);
    await shot(page, `page-own-${width}`);
    await page.getByRole("button", { name: /All event reports at Cedar House/ }).click();
    await expect(page.getByText(/Significant events you have reported at this home/)).toBeVisible();
    await expect(page.locator(".record-list .record-row")).toHaveCount(1);
    await fits(page);
    await shot(page, `home-tab-${width}`);
  });
}

test("a manager still reads every report at the home", async ({ page }) => {
  await signIn(page, "sarah.mitchell", `/#/event-reports/${COLLEAGUES}`);
  await expect(page.getByText(/raised her voice/).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /All event reports at Cedar House/ }).click();
  await expect(page.locator(".record-list .record-row")).toHaveCount(2);
  await expect(page.getByText(/Significant events you have reported/)).toHaveCount(0);
});
