import { test, expect, type Page } from "./fixtures";

/** Opening a chart is recorded, and administrators and auditors can see who did. */
async function signIn(page: Page, username: string) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("banner").or(page.locator(".topbar"))).toBeVisible({ timeout: 10_000 });
}

const openPage = (page: Page, name: string) =>
  page.locator(".sidebar").getByRole("button", { name, exact: true }).click();

async function openEllis(page: Page) {
  await openPage(page, "Individuals");
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  await expect(page.locator(".individual-chart").getByRole("heading", { name: "Ellis Hart", exact: true, level: 1 })).toBeVisible();
}

test("an auditor sees one entry for a chart opened twice", async ({ page }, testInfo) => {
  await signIn(page, "mark.delaney");
  await openEllis(page);
  await openEllis(page);
  await openPage(page, "Activity log");
  await page.getByRole("tab", { name: "Chart views" }).click();
  const views = page.locator(".timeline-row", { hasText: "Viewed chart" });
  await expect(views).toHaveCount(1);
  await expect(views).toContainText("opened Ellis Hart's chart");
  await page.screenshot({ path: testInfo.outputPath("chart-views.png") });

  await page.getByLabel("Search chart views").fill("nobody by this name");
  await expect(page.getByText("No matching activity")).toBeVisible();

  // Phone width: nothing runs off the side and the tabs are easy to tap.
  await page.getByLabel("Search chart views").fill("");
  await page.setViewportSize({ width: 390, height: 844 });
  const tab = page.getByRole("tab", { name: "Chart views" });
  if (await tab.isVisible()) {
    expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: testInfo.outputPath("chart-views-phone.png") });
  }
});

for (const [role, username] of [["HR", "tanya.brooks"], ["a program manager", "melissa.grant"]]) {
  test(`${role} reads the Activity log but not who viewed a chart`, async ({ page }) => {
    await signIn(page, username);
    await openPage(page, "Activity log");
    await expect(page.getByRole("heading", { name: "Activity", exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Chart views" })).toHaveCount(0);
  });
}
