import { test, expect, type Page } from "./fixtures";

/**
 * PR #562 review follow-up: when approved time off cannot be read, a shift is
 * not saved, on the phone or the desktop, and "Try again" clears the refusal
 * once it can. The other reads are covered in unreadChecks.test.tsx.
 */
test.setTimeout(90_000);

const REFUSAL = "Approved time off could not be read. This shift cannot be saved until it can be checked.";

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Damages (or repairs) the stored time-off rows, so the store's own read of them fails. */
async function breakTimeOff(page: Page, broken: boolean) {
  const touched = await page.evaluate((on) => {
    const key = "complyrer.hr.v1";
    const root = JSON.parse(localStorage.getItem(key) ?? "{}");
    let count = 0;
    for (const agency of Object.values(root) as Record<string, { timeOff?: unknown[] }>[])
      for (const bucket of Object.values(agency)) {
        bucket.timeOff = (bucket.timeOff ?? []).filter(Boolean);
        if (on) bucket.timeOff.push(null);
        count += 1;
      }
    localStorage.setItem(key, JSON.stringify(root));
    return count;
  }, broken);
  expect(touched).toBeGreaterThan(0);
}

for (const [width, height] of [[390, 844], [360, 568]] as const) {
  test(`phone Assign a shift: unreadable time off refuses the save at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signIn(page);
    const home = page.getByRole("heading", { name: "Today at Cedar House" });
    const picker = page.getByText("Select your home");
    await expect(home.or(picker).first()).toBeVisible({ timeout: 30_000 });
    if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
    await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Scheduling/ }).click();
    await expect(page.locator(".msh-week-houses")).toBeVisible();
    for (let i = 0; i < 4; i += 1) await page.getByRole("button", { name: /Next week/ }).click();
    await expect(page.locator(".msh-week-houses")).toContainText("no shifts this week");

    await breakTimeOff(page, true);
    await page.getByRole("button", { name: "Assign a shift", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: /^Assign a shift/ });
    await sheet.getByRole("combobox", { name: "Who is working" }).click();
    await page.getByRole("option", { name: /Direct support/ }).first().click();
    const refusal = sheet.getByRole("alert").filter({ hasText: REFUSAL });
    const save = sheet.getByRole("button", { name: "Save shift" });
    await expect(sheet.getByText(/this week with this shift/)).toBeVisible({ timeout: 30_000 });
    const reason = sheet.getByLabel(/^Reason/);
    if (await reason.isVisible()) await reason.fill("Working beside a senior staff member");
    await expect(refusal).toBeVisible();
    await expect(save).toBeDisabled();
    const retry = refusal.getByRole("button", { name: "Try again" });
    await retry.scrollIntoViewIfNeeded();
    const box = (await retry.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(48);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/unread-time-off-phone-${width}.png` });

    await breakTimeOff(page, false);
    await retry.click();
    await expect(refusal).toHaveCount(0);
    await expect(save).toBeEnabled({ timeout: 30_000 });

    // A new time starts the reason over.
    if (await reason.isVisible()) {
      await sheet.getByRole("button", { name: "Use evening hours" }).click();
      await expect(reason).toHaveValue("");
      await reason.fill("Working beside a senior staff member");
    }
    await save.click();
    await expect(page.getByText(/^Saved and published:/)).toBeVisible();
  });
}

test("desktop Change: unreadable time off refuses the save until it is read", async ({ page }) => {
  await signIn(page);
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("dialog", { name: "Interactive demo tour" }).waitFor({ timeout: 3_000 }).catch(() => undefined);
  await page.keyboard.press("Escape");
  await page.getByLabel("Filter by site").selectOption({ label: "Cedar House" });
  const board = page.locator('section[aria-label="This week\'s coverage"]');
  await expect(board.getByRole("button", { name: "Change" }).first()).toBeVisible({ timeout: 30_000 });
  await breakTimeOff(page, true);
  await board.getByRole("button", { name: "Next week" }).click();
  await expect(board.getByRole("alert")).toContainText("No shifts can be added until it can be checked.");
  await expect(board.getByRole("button", { name: "Fill open hours" })).toBeDisabled();
  await board.getByRole("button", { name: "This week" }).click();
  await expect(board.getByRole("button", { name: "Change" }).first()).toBeVisible();
  await board.getByRole("button", { name: "Change" }).first().click();

  const dialog = page.getByRole("dialog", { name: "Change this shift" });
  const save = dialog.getByRole("button", { name: "Save coverage" });
  await expect(dialog.getByRole("alert").filter({ hasText: REFUSAL })).toBeVisible();
  await expect(save).toBeDisabled();
  await dialog.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/unread-time-off-desktop.png`, animations: "disabled" });

  await breakTimeOff(page, false);
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog.getByText(REFUSAL)).toHaveCount(0);
  await expect(save).toBeEnabled({ timeout: 30_000 });
});
