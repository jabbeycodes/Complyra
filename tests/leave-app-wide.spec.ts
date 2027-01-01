import { test, expect, type Page } from "./fixtures";
import { mkdirSync } from "node:fs";

/**
 * A half-typed tracker entry or intake asks before any way out of its page
 * throws it away: the menu, search, sign-out, the browser's Back and a reload.
 * Forms with nothing to lose never ask.
 */
test.setTimeout(120_000);
const SHOTS = process.env.WALKTHROUGH_DIR ?? "playwright-report/screenshots";
const WIDTHS = [1440, 390];

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => Promise.allSettled(document.getAnimations()
    .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished)));
  await page.screenshot({ path: `${SHOTS}/leave-app-${name}.png` });
}

async function signIn(page: Page, width: number) {
  await page.setViewportSize({ width, height: width > 600 ? 1050 : 844 });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  if (width > 600) {
    await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
    return;
  }
  const picker = page.getByText("Select your home");
  const people = page.getByRole("button", { name: "People", exact: true });
  await picker.or(people).first().waitFor({ timeout: 30_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).click();
  await people.waitFor();
}

/** Picks a menu item, opening the menu first where it is a drawer. */
async function menu(page: Page, item: string) {
  const open = page.getByRole("button", { name: "Open navigation" });
  if (await open.isVisible()) await open.click();
  await page.locator(".sidebar").getByRole("button", { name: item, exact: true }).click();
}

async function openTracker(page: Page, width: number) {
  if (width > 600) await menu(page, "Individuals");
  else await page.getByRole("button", { name: "People", exact: true }).click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  const widget = page.locator(".health-track-widget");
  await widget.getByRole("tab", { name: "Weight", exact: true }).click();
  return widget.getByLabel("Weight (lb)");
}

async function openIntake(page: Page) {
  await page.evaluate(() => void (location.hash = "#/staff"));
  await expect(page.locator("main").getByRole("heading", { name: "Staff", exact: true }).first()).toBeVisible();
  await menu(page, "Intake");
  await page.getByRole("tab", { name: /Add by hand/ }).click();
  return page.getByLabel("Legal name");
}

async function pressSignOut(page: Page, width: number) {
  if (width > 600) {
    await page.getByRole("button", { name: "Your profile" }).click();
    await page.getByRole("dialog", { name: "Your profile" }).getByRole("button", { name: "Sign out" }).click();
  } else {
    // The bottom navigation steps aside while a field is being typed in, so the
    // person puts the keyboard away first. Scrolled down, it is a strip.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const more = page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true });
    const strip = page.getByRole("button", { name: "Show navigation" });
    await more.or(strip).first().waitFor();
    if (await strip.isVisible()) await strip.click();
    await more.click();
    await page.getByRole("dialog").getByRole("button", { name: /Sign out/ }).click();
  }
}

const question = (page: Page, title: string) => page.getByRole("alertdialog", { name: title });
/** The dialog swallows presses while it fades out, so the next step waits for it to go. */
async function answer(page: Page, title: string, label: string) {
  await question(page, title).getByRole("button", { name: label, exact: true }).click();
  await expect(page.locator(".modal-backdrop")).toHaveCount(0);
}
const anyQuestion = (page: Page) => page.getByRole("alertdialog");

/** No one reloads in the same instant they type, and Chromium can miss a prompt registered that recently. */
async function reload(page: Page) {
  await page.waitForTimeout(250);
  await page.reload();
}

for (const width of WIDTHS) {
  test(`${width}px: a half-typed tracker entry asks before the menu`, async ({ page }) => {
    await signIn(page, width);
    const weight = await openTracker(page, width);
    const address = page.url();
    const ask = question(page, "Discard this entry?");
    await weight.fill("154.5");
    await menu(page, "Requirements");
    await expect(ask).toBeVisible();
    for (const name of ["Keep editing", "Discard entry"]) {
      const button = ask.getByRole("button", { name });
      await expect.poll(async () => (await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }
    await shot(page, `${width}-tracker-menu`);
    await answer(page, "Discard this entry?", "Keep editing");
    await expect(weight).toHaveValue("154.5");
    await expect(weight).toBeFocused();
    // The menu is out of the way of the field.
    await expect(page.locator(".sidebar.mobile-open")).toHaveCount(0);
    expect(page.url()).toBe(address);

    await menu(page, "Requirements");
    await answer(page, "Discard this entry?", "Discard entry");
    await expect(page).toHaveURL(/#\/requirements$/);
    await expect(page.locator(".individual-chart")).toHaveCount(0);
    await expect(anyQuestion(page)).toHaveCount(0);
  });

  test(`${width}px: a half-typed tracker entry asks before the browser's Back`, async ({ page }) => {
    await signIn(page, width);
    const weight = await openTracker(page, width);
    const address = page.url();
    await weight.fill("154.5");
    await page.goBack();
    await expect(question(page, "Discard this entry?")).toBeVisible();
    expect(page.url(), "the address still names the chart").toBe(address);
    await answer(page, "Discard this entry?", "Keep editing");
    await expect(weight).toHaveValue("154.5");

    await page.goBack();
    await answer(page, "Discard this entry?", "Discard entry");
    await expect(page.locator(".individual-chart")).toHaveCount(0);
    if (width > 600) await expect(page).toHaveURL(/#\/individuals$/);
    // On a phone, Back returns to the screen the chart was opened from.
    else await expect(page.getByRole("button", { name: /Ellis Hart/ }).first()).toBeVisible();
    await expect(anyQuestion(page)).toHaveCount(0);
  });

  test(`${width}px: a half-typed tracker entry asks before signing out`, async ({ page }) => {
    await signIn(page, width);
    const weight = await openTracker(page, width);
    await weight.fill("154.5");
    await pressSignOut(page, width);
    await answer(page, "Discard this entry?", "Keep editing");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(weight).toHaveValue("154.5");
    await expect(weight).toBeFocused();

    await pressSignOut(page, width);
    await answer(page, "Discard this entry?", "Discard entry");
    await expect(page.getByLabel("Provider code")).toBeVisible();
    await expect(anyQuestion(page)).toHaveCount(0);
  });

  test(`${width}px: the chart's own Back button asks once, not twice`, async ({ page }) => {
    await signIn(page, width);
    await (await openTracker(page, width)).fill("154.5");
    await page.locator(".individual-chart").getByRole("button", { name: /^Back to / }).click();
    await answer(page, "Discard this entry?", "Discard entry");
    await expect(page.locator(".individual-chart")).toHaveCount(0);
    await expect(anyQuestion(page)).toHaveCount(0);
  });

  test(`${width}px: a half-typed intake asks before the menu and the browser's Back`, async ({ page }) => {
    await signIn(page, width);
    const name = await openIntake(page);
    await name.fill("Draft Test Person");
    await menu(page, "Requirements");
    await expect(question(page, "Discard this intake?")).toBeVisible();
    await shot(page, `${width}-intake-menu`);
    await answer(page, "Discard this intake?", "Keep editing");
    await expect(name).toHaveValue("Draft Test Person");
    await expect(name).toBeFocused();
    await expect(page).toHaveURL(/#\/intake$/);

    // The page it is already on loses nothing, so it does not ask.
    await menu(page, "Intake");
    await expect(anyQuestion(page)).toHaveCount(0);
    await expect(name).toHaveValue("Draft Test Person");

    await page.goBack();
    await answer(page, "Discard this intake?", "Keep editing");
    await expect(page).toHaveURL(/#\/intake$/);
    await expect(name).toHaveValue("Draft Test Person");
    await page.goBack();
    await answer(page, "Discard this intake?", "Discard intake");
    await expect(page).toHaveURL(/#\/staff$/);
  });

  test(`${width}px: changes to a saved intake draft ask, and say the draft stays`, async ({ page }) => {
    await signIn(page, width);
    const name = await openIntake(page);
    await name.fill("Saved Test Person");
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(page.getByText("Draft saved. It is not on any roster yet.")).toBeVisible();
    await menu(page, "Requirements"); // just saved: no question
    await expect(page).toHaveURL(/#\/requirements$/);
    await menu(page, "Intake");
    await page.getByRole("button", { name: "Resume", exact: true }).first().click();
    await name.fill("Changed Test Person");
    await menu(page, "Requirements");
    await expect(question(page, "Discard your changes?")).toContainText("The saved draft stays as it was.");
    await answer(page, "Discard your changes?", "Discard changes");
    await expect(page).toHaveURL(/#\/requirements$/);
  });

  test(`${width}px: forms with nothing to lose never ask`, async ({ page }) => {
    await signIn(page, width);
    const leaves = async () => {
      const from = page.url();
      await menu(page, "Requirements");
      await expect(page).toHaveURL(/#\/requirements$/);
      await expect(anyQuestion(page)).toHaveCount(0);
      await page.goBack();
      await expect(page).toHaveURL(from);
    };
    const weight = await openTracker(page, width);
    const widget = page.locator(".health-track-widget");
    const tab = widget.getByRole("tab", { name: "Weight", exact: true });
    await leaves(); // untouched
    await tab.click();
    await weight.fill("154.5");
    await weight.fill("");
    await leaves(); // typed and emptied
    await tab.click();
    await widget.locator('form input[type="date"]').first().fill("2026-09-10");
    await leaves(); // date only
    await tab.click();
    await weight.fill("154.5");
    await widget.getByRole("button", { name: "Add record" }).click();
    await expect(widget.getByRole("status")).toContainText("Saved:");
    await leaves(); // just saved

    const name = await openIntake(page);
    await leaves();
    await page.getByRole("tab", { name: /Add by hand/ }).click();
    await name.fill("Draft Test Person");
    await name.fill("");
    await leaves();
  });

  test(`${width}px: closing or reloading asks only while something is unsaved`, async ({ page }) => {
    const prompts: string[] = [];
    page.on("dialog", (dialog) => {
      prompts.push(dialog.type());
      void dialog.accept();
    });
    await signIn(page, width);
    const weight = await openTracker(page, width);
    await weight.fill("154.5");
    await weight.fill("");
    await reload(page);
    expect(prompts).toEqual([]);

    await page.locator(".health-track-widget").getByRole("tab", { name: "Weight", exact: true }).click();
    await weight.fill("154.5");
    await reload(page);
    expect(prompts).toEqual(["beforeunload"]);

    const name = await openIntake(page);
    await reload(page);
    expect(prompts).toHaveLength(1);
    await page.getByRole("tab", { name: /Add by hand/ }).click();
    await name.fill("Draft Test Person");
    await reload(page);
    expect(prompts).toHaveLength(2);
  });
}
