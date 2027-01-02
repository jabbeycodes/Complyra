import { test, expect, type Page } from "./fixtures";
import { RULE_CATALOG } from "../src/data/rules";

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
  await page.getByRole("button", { name: /^Weekly hours limit/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("New value").fill("45");
  await dialog.getByLabel("Reason").fill("Contract allows 45 hours");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Weekly hours limit.*45 hours.*Default 40 hours/s })).toBeVisible();
  await expect(page.getByRole("combobox", { name: /^Show/ })).toContainText("Changed (1)");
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

async function openRules(page: Page, width = 1440) {
  await page.setViewportSize({ width, height: 900 });
  await signIn(page, "COMPLYRER-MO", "platform.owner");
  await expect(page.getByRole("heading", { name: "Platform", exact: true })).toBeVisible({ timeout: 10_000 });
  await page.goto("/#/settings");
  await expect(page.getByRole("button", { name: /^Note grace/ })).toBeVisible();
}
const shot = async (page: Page, name: string) => {
  if (process.env.OP_SHOTS) await page.screenshot({ path: `${process.env.OP_SHOTS}/${name}.png` });
};

test("settings: search, filter, schedule a change and cancel it", async ({ page }) => {
  await openRules(page);
  await shot(page, "rules-list-1440");
  await page.getByLabel("Find a setting").fill("prn reminder");
  await expect(page.locator(".rule-row")).toHaveCount(1);
  await page.getByLabel("Find a setting").fill("zzz");
  await page.getByRole("button", { name: "Show all settings" }).click();
  await expect(page.locator(".rule-row")).toHaveCount(RULE_CATALOG.length);
  await page.getByRole("button", { name: /^Delegations expire/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("On", { exact: true }).check();
  await dialog.getByLabel("Later", { exact: true }).check();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Add a reason for the change.");
  await dialog.getByLabel("Reason").fill("New nurse policy");
  await shot(page, "rules-editor-1440");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Scheduled 1" }).click();
  await expect(page.locator(".rule-row")).toHaveCount(1);
  await page.locator(".rule-row").click();
  await dialog.getByRole("button", { name: "Cancel this change" }).click();
  await expect(dialog.getByRole("button", { name: "Cancel this change" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Scheduled 0" })).toBeVisible();
});

test("settings: one change for several agencies, then copy settings across", async ({ page }) => {
  await openRules(page, 390);
  await page.locator("#rules-agency").selectOption({ label: "Evergreen Care · EVERGREEN-MO" });
  await page.getByRole("button", { name: /^Warn staff at/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Remove 9" }).click();
  await dialog.getByLabel("Add a number").fill("12");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog.getByText(/write-up point would come too late/)).toBeVisible();
  await noOverflow(page, 390);
  await shot(page, "rules-editor-390");
  await page.keyboard.press("Escape");
  await expect(dialog.getByText("Discard your changes?")).toBeVisible();
  await dialog.getByRole("button", { name: "Discard" }).click();

  await page.getByRole("button", { name: /^Days to dispute/ }).click();
  await dialog.getByLabel("New value").fill("10");
  await dialog.getByText("Also apply to other agencies").click();
  await dialog.getByLabel("All agencies").check();
  await dialog.getByLabel("Reason").fill("Agreed policy");
  await dialog.getByRole("button", { name: "Save to 2 agencies" }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole("button", { name: /^Days to finish CPI/ }).click();
  await dialog.getByLabel("New value").fill("45");
  await dialog.getByLabel("Reason").fill("State allows 45");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.locator("#rules-agency").selectOption({ label: "Complyrer · COMPLYRER-MO" });
  await expect(page.getByRole("button", { name: /^Days to dispute.*10 days/s })).toBeVisible();
  await page.getByRole("button", { name: "Copy from another agency" }).click();
  await dialog.getByLabel("Copy from").selectOption({ label: "Evergreen Care · EVERGREEN-MO" });
  await expect(dialog.getByText("30 days → 45 days")).toBeVisible();
  await dialog.getByLabel("Reason").fill("Match Evergreen");
  await page.waitForTimeout(400);
  await shot(page, "rules-copy-390");
  await dialog.getByRole("button", { name: "Copy 1 setting" }).click();
  await expect(page.getByRole("button", { name: /^Days to finish CPI.*45 days/s })).toBeVisible();
});

test("settings: an agency administrator can change open settings only", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, "EVERGREEN-MO", "sarah.mitchell");
  await expect(page.locator(".sidebar")).toBeVisible({ timeout: 10_000 });
  await page.goto("/#/settings");
  await page.getByRole("button", { name: /^Agency rules.*Whole agency/s }).click();
  await page.getByRole("button", { name: /^Weekly hours limit/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Locked. Only Complyrer can change this.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^PRN follow-up due after/ }).click();
  await expect(dialog.getByRole("group", { name: "Who can change it" })).toHaveCount(0);
  await dialog.getByLabel("New value").fill("45");
  await dialog.getByLabel("Reason").fill("RN request");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: /^PRN follow-up due after.*45 minutes/s })).toBeVisible();
});

test("phone: a waiting agency is approved with a reason, which stays in the log", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/setup");
  await page.getByLabel("Agency name").fill("Sample Review Homes");
  await page.getByLabel("Home state").selectOption("MO");
  await page.getByLabel("Agency email").fill("review@example.invalid");
  await page.getByLabel("First administrator name").fill("Sample Admin");
  await page.locator('input[autocomplete="new-password"]').first().fill("TempPass!1");
  await page.locator("button.login-submit").click();
  await page.getByRole("button", { name: "Continue to sign in" }).click();
  await signIn(page, "COMPLYRER-MO", "platform.owner");

  const waiting = page.getByRole("region", { name: "Waiting for review" });
  await waiting.getByRole("button", { name: "Approve" }).click();
  const dialog = page.getByRole("dialog", { name: "Approve Sample Review Homes?" });
  const save = dialog.getByRole("button", { name: "Approve agency" });
  await save.click();
  await expect(dialog.getByText("Add a reason of up to 1,000 characters.")).toBeVisible();
  for (const button of [save, dialog.getByRole("button", { name: "Cancel" })])
    // The dialog scales in, so its first frames measure a little small.
    await expect.poll(async () => (await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await noOverflow(page, 390);
  await shot(page, "review-390");
  await dialog.getByLabel("Reason").fill("License checked with the state");
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(waiting).toContainText("No agencies are waiting.");
  await page.goto("/#/activity");
  await expect(page.locator("main")).toContainText("Sample Review Homes approved: License checked with the state");
});

test("phone: the demo and Complyrer's own agency are listed, but not counted as customers", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "COMPLYRER-MO", "platform.owner");
  await expect(page.getByText("Customers only.", { exact: false })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Active 0" })).toBeVisible();
  await page.goto("/#/agencies");
  const list = page.getByRole("region", { name: "Agency list" });
  await expect(list.locator(".op-row")).toHaveCount(2);
  const types = page.getByRole("group", { name: "Filter by type" });
  await types.getByRole("button", { name: "Demo" }).click();
  await expect(list.locator(".op-row")).toHaveCount(1);
  await expect(list).toContainText("Evergreen Care");
  await expect(list).toContainText("Set up by Complyrer Sep 1, 2026");
  await types.getByRole("button", { name: "Customers" }).click();
  await expect(list).toContainText("No agencies match.");
  for (const button of await types.getByRole("button").all())
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await noOverflow(page, 390);
  await shot(page, "agencies-types-390");
});

test("phone: a new agency shows in the trend, and its number opens that agency", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/setup");
  await page.getByLabel("Agency name").fill("Sample Trend Homes");
  await page.getByLabel("Home state").selectOption("MO");
  await page.getByLabel("Agency email").fill("trend@example.invalid");
  await page.getByLabel("First administrator name").fill("Sample Admin");
  await page.locator('input[autocomplete="new-password"]').first().fill("TempPass!1");
  await page.locator("button.login-submit").click();
  await page.getByRole("button", { name: "Continue to sign in" }).click();
  await signIn(page, "COMPLYRER-MO", "platform.owner");

  const trend = page.getByRole("region", { name: "New agencies" });
  await expect(trend.getByRole("status")).toHaveText("1 agency joined in this period, 1 in total by the end of it.", { timeout: 10_000 });
  await expect(trend.getByRole("img", { name: /^Joined, .* Highest: 1\.$/ })).toBeVisible();
  await expect(trend).toContainText("No actions recorded by customers.");
  const day = trend.getByRole("list", { name: "Dates agencies joined" }).getByRole("button");
  await expect(day).toHaveCount(1);
  const periods = trend.getByRole("group", { name: "Period" }).getByRole("button");
  for (const button of [day, ...(await periods.all()), trend.getByLabel("From"), page.getByRole("button", { name: "Waiting 1" })])
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await noOverflow(page, 390);
  await trend.scrollIntoViewIfNeeded();
  if (process.env.OP_SHOTS) await trend.screenshot({ path: `${process.env.OP_SHOTS}/trend-390.png` });
  await periods.filter({ hasText: "12 months" }).click();
  await expect(day).toContainText("1 agency joined, 1 in total");
  if (process.env.OP_SHOTS) await trend.screenshot({ path: `${process.env.OP_SHOTS}/trend-year-390.png` });
  await trend.getByLabel("Through").fill("2020-01-01");
  await expect(trend.getByRole("alert")).toHaveText("The first date must not be after the last one.");
  await periods.filter({ hasText: "30 days" }).click();

  // The day opens the agencies behind it; the demo and Complyrer are not among them.
  await day.click();
  await expect(page.getByRole("heading", { name: "Agencies", exact: true })).toBeVisible();
  const list = page.getByRole("region", { name: "Agency list" });
  await expect(list).toContainText("Sample Trend Homes");
  await expect(list).not.toContainText("Evergreen Care");
  await expect(page.getByLabel("Added from")).not.toHaveValue("");
  await noOverflow(page, 390);
  await shot(page, "agencies-dates-390");
  await page.getByLabel("Added from").fill("2020-01-01");
  await page.getByLabel("Added through").fill("2020-01-02");
  await expect(list).toContainText("No agencies match.");
  await page.getByRole("button", { name: "Clear dates" }).click();
  await expect(list).toContainText("Sample Trend Homes");

  // A count opens its status. The menu opens the whole list again.
  const bar = page.getByRole("navigation", { name: "Mobile" });
  await bar.getByRole("button", { name: "Platform" }).click();
  await page.getByRole("button", { name: "Waiting 1" }).click();
  await expect(page.getByRole("button", { name: /^Waiting \d/ })).toHaveAttribute("aria-pressed", "true");
  await bar.getByRole("button", { name: "Platform" }).click();
  await bar.getByRole("button", { name: "Agencies" }).click();
  await expect(list).toContainText("Evergreen Care");
});

test("phone: an agency is suspended, its staff see why, and reactivating lets them back in", async ({ page }) => {
  test.setTimeout(60_000); // Four sign-ins.
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "COMPLYRER-MO", "platform.owner");
  await expect(page.getByRole("heading", { name: "Platform", exact: true })).toBeVisible({ timeout: 10_000 });
  await page.goto("/#/agencies");
  const list = page.getByRole("region", { name: "Agency list" });
  await expect(list.getByRole("button", { name: "Suspend Complyrer" })).toHaveCount(0);
  await list.getByRole("button", { name: "Suspend Evergreen Care" }).click();
  const suspend = page.getByRole("dialog", { name: "Suspend Evergreen Care?" });
  await suspend.getByRole("button", { name: "Suspend agency" }).click();
  await expect(suspend.getByText("Add a reason of up to 1,000 characters.")).toBeVisible();
  await suspend.getByLabel("Reason").fill("Contract ended");
  await noOverflow(page, 390);
  await shot(page, "suspend-390");
  await suspend.getByRole("button", { name: "Suspend agency" }).click();
  await expect(suspend).toHaveCount(0);
  await expect(list.locator(".badge.suspended")).toHaveText("Suspended");
  await expect(list.getByRole("button", { name: "Settings for Evergreen Care" })).toHaveCount(0);
  await shot(page, "suspended-list-390");

  const signOut = async () => {
    // The saved message sits over the profile button.
    await page.getByRole("button", { name: "Dismiss notification" }).click();
    await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More" }).click();
    await page.getByRole("button", { name: "Your profile" }).click();
    await page.getByRole("dialog", { name: "Your profile" }).getByRole("button", { name: "Sign out" }).click();
  };
  await signOut();
  await signIn(page, "EVERGREEN-MO", "sarah.mitchell");
  await expect(page.getByRole("heading", { name: "Access is suspended" })).toBeVisible({ timeout: 10_000 });
  const again = page.getByRole("button", { name: "Check again" });
  await again.click();
  await expect(page.getByText("Access is still suspended.")).toBeVisible();
  expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await noOverflow(page, 390);
  await shot(page, "suspended-screen-390");
  await page.getByRole("button", { name: "Sign out" }).click();

  await signIn(page, "COMPLYRER-MO", "platform.owner");
  await expect(page.locator(".op-stats")).toContainText("Waiting", { timeout: 10_000 });
  await page.goto("/#/agencies");
  await list.getByRole("button", { name: "Reactivate Evergreen Care" }).click();
  const reactivate = page.getByRole("dialog", { name: "Reactivate Evergreen Care?" });
  await reactivate.getByLabel("Reason").fill("Renewed");
  await reactivate.getByRole("button", { name: "Reactivate agency" }).click();
  await expect(list.getByRole("button", { name: "Suspend Evergreen Care" })).toBeVisible();
  await signOut();
  await signIn(page, "EVERGREEN-MO", "sarah.mitchell");
  await expect(page.getByRole("button", { name: /Account menu/ })).toBeVisible({ timeout: 10_000 });
});
