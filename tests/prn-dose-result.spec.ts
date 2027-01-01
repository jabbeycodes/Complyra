import { test, expect, type Page, openMobileMar, homePickerShown } from "./fixtures";

/**
 * Issue #100: what staff saw after a PRN dose is kept on that dose, and the
 * day, the month grid and its printed copy all show it.
 */
test.use({ actionTimeout: 10_000 });
test.setTimeout(60_000);
const ELLIS = "#/plans/00000000-0000-4000-8000-000000000101";

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}
const shot = (page: Page, name: string, fullPage = false) =>
  page.screenshot({ path: `${process.env.WALKTHROUGH_DIR ?? "playwright-report/screenshots"}/prn-${name}.png`, fullPage });
const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test("desktop: log a PRN dose, record its result, read both on the month and its print", async ({ page }) => {
  await signIn(page);
  await expect(page.locator(".topbar")).toBeVisible();
  await page.goto(`/${ELLIS}`);
  const prn = page.locator(".mar-prn");
  await prn.getByRole("button", { name: "Log PRN dose" }).first().click();
  await prn.getByLabel(/^Why .* was given \(required\)/).fill("Headache");
  await prn.getByRole("button", { name: "Log PRN dose" }).click();
  await expect(prn.getByText("Result not recorded")).toBeVisible();
  await prn.getByRole("button", { name: /^Record result for/ }).click();
  await prn.getByLabel(/^What you saw after/).fill("Headache gone after 30 minutes");
  await shot(page, "desktop-form");
  await prn.getByRole("button", { name: "Save result" }).click();
  await expect(prn.getByText(/Result: Headache gone after 30 minutes/)).toBeVisible();
  await expect(prn.getByRole("button", { name: /^Record result for/ })).toHaveCount(0);

  await page.getByRole("radio", { name: "Month" }).or(page.getByRole("button", { name: "Month", exact: true })).first().click();
  const list = page.locator(".mar-month-prn");
  await expect(list.locator("tbody tr").filter({ hasText: "Headache gone after 30 minutes" })).toHaveCount(1);
  await list.scrollIntoViewIfNeeded();
  await shot(page, "desktop-month");

  await page.evaluate(() => { window.print = () => {}; });
  await page.getByRole("button", { name: "Print month" }).click();
  await page.emulateMedia({ media: "print" });
  const copy = page.locator(".mar-month-print-copy .mar-month-prn");
  await expect(copy).toBeVisible();
  await expect(copy).toContainText("Headache gone after 30 minutes");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(255, 255, 255)");
  await shot(page, "month-print", true);
});

for (const width of [320, 390]) {
  test(`phone ${width}px: the result is recorded from the dose history`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await signIn(page);
    if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).click();
    await openMobileMar(page);
    await page.getByRole("button", { name: /Ellis Hart/ }).click();
    await page.getByRole("radio", { name: "PRN", exact: true }).click();
    await page.getByRole("button", { name: "Log dose" }).first().click();
    await page.getByLabel(/^Why/).fill("Headache");
    await page.getByRole("button", { name: /^(Log PRN dose|Log dose|Save)/ }).last().click();
    const record = page.getByRole("button", { name: /^Record result for/ }).first();
    await record.scrollIntoViewIfNeeded();
    expect((await record.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await record.click();
    await page.getByLabel(/^What you saw after/).fill("Headache gone after 30 minutes");
    await noSidewaysScroll(page);
    await shot(page, `phone-${width}-form`);
    await page.getByRole("button", { name: "Save result" }).click();
    await expect(page.getByText(/Result: Headache gone after 30 minutes/)).toBeVisible();
    await noSidewaysScroll(page);
    await shot(page, `phone-${width}-saved`);
  });
}
