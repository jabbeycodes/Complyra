import { expect, test, type Page } from "@playwright/test";
import { DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "../src/data/seed";
import { DEMO_PASSWORD } from "../src/data/types";

const MINUTE = 60_000;

async function signIn(page: Page) {
  await page.clock.install({ time: new Date("2026-09-12T12:00:00-05:00") });
  await page.goto("/");
  await page.getByLabel("Provider code").fill(DEMO_AGENCY_CODE);
  await page.getByLabel("Username").fill(DEMO_ADMIN_USERNAME);
  await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".topbar")).toBeVisible();
}

async function openIdleSettings(page: Page) {
  await page.locator(".sidebar").getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("region", { name: "Session security" });
  await expect(settings.getByLabel("Idle timeout (minutes)")).toBeEnabled();
  return settings;
}

function warning(page: Page) {
  return page.getByRole("dialog", { name: "You’ll be signed out soon" });
}

test("idle expiry clears agency records and the persisted sign-in", async ({ page }) => {
  await signIn(page);
  const records = page.locator(".app-shell");
  await page.locator(".sidebar").getByRole("button", { name: "Staff", exact: true }).click();
  await expect(records.getByRole("row").nth(1)).toBeVisible();

  await page.clock.fastForward(29 * MINUTE + 1_000);
  await expect(warning(page)).toBeVisible();
  await page.clock.fastForward(MINUTE);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(records).toHaveCount(0);
  await expect(page.getByRole("row")).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("an updated timeout applies immediately and interaction renews the idle clock", async ({ page }) => {
  await signIn(page);
  const settings = await openIdleSettings(page);
  const input = settings.getByLabel("Idle timeout (minutes)");
  await expect(input).toHaveValue("30");
  await input.fill("5");
  await settings.getByRole("button", { name: "Save idle timeout" }).click();
  await expect(page.getByRole("region", { name: "Notifications" }).getByText("Idle timeout saved.")).toBeVisible();

  await page.clock.fastForward(3 * MINUTE);
  await page.keyboard.press("Tab");
  await page.clock.fastForward(2 * MINUTE + 1_000);
  await expect(warning(page)).toHaveCount(0);
  await expect(settings).toBeVisible();

  await page.clock.fastForward(2 * MINUTE);
  await expect(warning(page)).toBeVisible();
  await warning(page).getByRole("button", { name: "Stay signed in" }).click();
  await expect(warning(page)).toHaveCount(0);
  await page.clock.fastForward(MINUTE + 1_000);
  await expect(settings).toBeVisible();

  await page.clock.fastForward(4 * MINUTE);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("an administrator can disable automatic sign-out with the kiosk safety note", async ({ page }) => {
  await signIn(page);
  const settings = await openIdleSettings(page);
  await expect(settings.getByText("Disabling automatic sign-out reduces kiosk safety.")).toBeVisible();
  await settings.getByLabel("Disable automatic sign-out").check();
  await settings.getByRole("button", { name: "Save idle timeout" }).click();
  await expect(page.getByRole("region", { name: "Notifications" }).getByText("Idle timeout saved.")).toBeVisible();

  await page.reload();
  await page.locator(".sidebar").getByRole("button", { name: "Settings", exact: true }).click();
  const restoredSettings = page.getByRole("region", { name: "Session security" });
  await expect(restoredSettings.getByLabel("Disable automatic sign-out")).toBeChecked();
  await page.clock.fastForward(31 * MINUTE);
  await expect(warning(page)).toHaveCount(0);
  await expect(restoredSettings).toBeVisible();
});

test("text entered without a key press keeps the session, and it still ends once the entry stops", async ({ page }) => {
  await signIn(page);
  await page.evaluate(() => void (location.hash = "#/plans/00000000-0000-4000-8000-000000000101"));
  await page.getByRole("button", { name: "New shift note" }).click();
  const note = page.locator("form.overview-editor", { hasText: "Counts toward" }).locator("textarea").first();
  await note.click();
  // Dictation and a phone's own pickers send the text alone, as insertText does.
  for (const words of ["Ate breakfast. ", "Walked to the park. ", "Called family. ", "Rested."]) {
    await page.clock.fastForward(10 * MINUTE);
    await page.keyboard.insertText(words);
  }
  await expect(note).toHaveValue("Ate breakfast. Walked to the park. Called family. Rested.");
  await expect(warning(page)).toHaveCount(0);

  await page.clock.fastForward(30 * MINUTE + 1_000);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(note).toHaveCount(0);
});
