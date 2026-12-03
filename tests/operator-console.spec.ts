import { test, expect, type Page } from "./fixtures";

async function signIn(page: Page, code: string, user: string) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill(code);
  await page.getByLabel("Username").fill(user);
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}
const noOverflow = async (page: Page, width: number) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

for (const width of [320, 390, 768, 1024, 1440]) {
  test(`platform owner reaches every operator page at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await signIn(page, "COMPLYRER-MO", "platform.owner");
    await expect(page.getByRole("heading", { name: "Platform", exact: true })).toBeVisible({ timeout: 10_000 });
    for (const care of ["Time Clock", "Quick log", "ISP Data"])
      await expect(page.getByRole("button", { name: care })).toHaveCount(0);
    for (const slug of ["platform", "agencies", "settings", "ai-settings", "staff", "roles", "activity"]) {
      await page.goto(`/#/${slug}`);
      await expect(page).toHaveURL(new RegExp(`#/${slug}$`));
      await expect(page.locator("main h1").first()).toBeVisible();
      await noOverflow(page, width);
      if (process.env.OP_SHOTS) await page.screenshot({ path: `${process.env.OP_SHOTS}/${slug}-${width}.png` });
    }
    await page.goto("/#/individuals");
    await expect(page).toHaveURL(/#\/platform$/);
  });
}

test("phone: search an agency, open its settings, change a rule", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "COMPLYRER-MO", "platform.owner");
  const bar = page.getByRole("navigation", { name: "Mobile" });
  await bar.getByRole("button", { name: "Agencies" }).click();
  await page.getByLabel("Search agencies").fill("evergreen");
  await page.getByRole("button", { name: /^Settings for Evergreen/ }).click();
  await expect(page.locator("#rules-agency option:checked")).toContainText("EVERGREEN-MO");
  await page.getByLabel("Category").selectOption({ label: "Hours & overtime" });
  // Cards fit the panel: nothing hides behind a sideways scroll.
  expect(await page.locator(".table-scroll").first().evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "Change Weekly hours limit" }).click();
  await page.getByLabel(/^New value/).fill("45");
  await page.getByLabel("Reason").fill("Contract allows 45 hours");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/1 of \d+ settings differ/)).toBeVisible();
  await noOverflow(page, 390);
  if (process.env.OP_SHOTS) await page.screenshot({ path: `${process.env.OP_SHOTS}/rules-390.png` });
  await bar.getByRole("button", { name: "More" }).click();
  await expect(page.locator(".sidebar").getByRole("button", { name: "Activity log" })).toBeVisible();
});

test("phone: agency staff reach Settings from the account menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "EVERGREEN-MO", "sarah.mitchell");
  await page.getByRole("button", { name: /Account menu/ }).waitFor({ timeout: 10_000 });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Account menu/ }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
});
