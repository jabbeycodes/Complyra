import { test, expect, type Page, homePickerShown } from "./fixtures";

/**
 * PR #105: a record that raises an alert waits on the Overview, on the chart
 * and on the phone's Health page until someone says what was done.
 */
test.use({ actionTimeout: 10_000 });
test.setTimeout(60_000);
const ELLIS = "#/plans/00000000-0000-4000-8000-000000000101";

async function signIn(page: Page) {
  // Records from before January 2027 are not asked for.
  await page.clock.setFixedTime(new Date("2027-02-10T12:00:00-06:00"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${process.env.WALKTHROUGH_DIR ?? "playwright-report/screenshots"}/review-${name}.png` });

test("desktop: a fever waits on the chart and the Overview until it is reviewed", async ({ page }) => {
  await signIn(page);
  await expect(page.locator(".topbar")).toBeVisible();
  await page.goto(`/${ELLIS}`);
  const trackers = page.locator(".health-track-widget");
  await trackers.getByRole("tab", { name: "Vitals" }).click();
  for (const temperature of ["102", "103"]) {
    await trackers.getByLabel(/^Temperature/).fill(temperature);
    await trackers.getByRole("button", { name: "Add record" }).click();
    await expect(trackers.locator(".health-entry").filter({ hasText: temperature })).toContainText("Needs review");
  }
  const first = trackers.locator(".health-entry").filter({ hasText: "102" });
  await first.getByRole("button", { name: /^Mark reviewed/ }).click();
  await first.getByLabel(/^What was done/).fill("Called the nurse. Rechecked at noon.");
  await first.scrollIntoViewIfNeeded();
  await shot(page, "chart-form");
  await first.getByRole("button", { name: "Save review" }).click();
  await expect(first).toContainText(/Reviewed .*: Called the nurse\. Rechecked at noon\./);
  await expect(first.getByText("Needs review")).toHaveCount(0);
  await shot(page, "chart-done");

  await page.getByRole("button", { name: "Overview", exact: true }).first().click();
  const list = page.locator(".health-review");
  await list.scrollIntoViewIfNeeded();
  await expect(list.locator("li")).toHaveCount(1);
  await expect(list.locator("li")).toContainText("Ellis Hart");
  await shot(page, "overview");
  await list.getByRole("button", { name: /^Mark reviewed/ }).click();
  await list.getByLabel(/^What was done/).fill("Seen by the nurse.");
  await list.getByRole("button", { name: "Save review" }).click();
  await expect(list.locator("li")).toHaveCount(0);
  await expect(list).toContainText("Your note is kept with the record");
});

for (const width of [320, 390]) {
  test(`phone ${width}px: it waits on Health, for everyone and for the person`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await signIn(page);
    if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).click();
    await page.getByRole("button", { name: /Medications/ }).first().click();
    await page.getByRole("button", { name: /Ellis Hart/ }).click();
    await page.getByRole("button", { name: /^Log Vitals/ }).click();
    await page.getByLabel(/^Temperature/).fill("102");
    await page.getByRole("button", { name: /^Save/ }).click();
    const list = page.locator(".health-review");
    await expect(list.locator("li")).toHaveCount(1);
    const mark = list.getByRole("button", { name: /^Mark reviewed/ });
    expect((await mark.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await page.getByRole("button", { name: /All Individuals/ }).click();
    await expect(list.locator("li")).toContainText("Ellis Hart");
    await list.scrollIntoViewIfNeeded();
    await shot(page, `phone-${width}-everyone`);
    await mark.click();
    await list.getByLabel(/^What was done/).fill("Called the nurse.");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await shot(page, `phone-${width}-form`);
    await list.getByRole("button", { name: "Save review" }).click();
    await expect(list.locator("li")).toHaveCount(0);
  });
}
