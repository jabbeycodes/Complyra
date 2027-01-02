import { test, expect, type Locator, type Page } from "./fixtures";

/**
 * The Assign training dialog's labels had no layout of their own, so each one
 * ran on beside the previous list: "Site" sat to the right of the Staff member
 * list. Every label belongs directly above its own field, and the dialog needs
 * a plain Cancel. Measured in a real browser: markup alone cannot show this.
 */
test.setTimeout(120_000);

const VIEWS = [
  { name: "desktop", mode: "desktop", width: 1280, height: 900 },
  { name: "phone", mode: "mobile", width: 390, height: 844 },
] as const;

async function openTraining(page: Page, view: (typeof VIEWS)[number]) {
  await page.setViewportSize({ width: view.width, height: view.height });
  await page.addInitScript((mode) => localStorage.setItem("complyrer.viewMode", mode), view.mode);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(view.mode === "desktop" ? ".topbar" : ".msh-main")).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => { location.hash = "#/training"; });
  await expect(page.getByRole("heading", { name: "Training", exact: true, level: 1 })).toBeVisible({ timeout: 30_000 });
}

/** Every field whose label is not directly above it, in its own row; [] when all are. */
const misplaced = (dialog: Locator) =>
  dialog.locator("form").evaluate((form) => {
    const found: string[] = [];
    let previousBottom = -Infinity;
    for (const field of form.querySelectorAll<HTMLElement>("select, textarea, input:not([type=checkbox])")) {
      const label = field.closest("label")!;
      const text = [...label.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim())!;
      const words = document.createRange();
      words.selectNodeContents(text);
      const label_ = words.getBoundingClientRect();
      const box = field.getBoundingClientRect();
      const name = text.textContent!.trim();
      if (label_.bottom > box.top + 0.5) found.push(`${name}: label is not above its field`);
      if (Math.abs(label_.left - box.left) > 2) found.push(`${name}: label does not start where its field starts`);
      if (label_.top < previousBottom - 0.5) found.push(`${name}: label is beside the field before it`);
      if (box.right > document.documentElement.clientWidth) found.push(`${name}: field runs off the screen`);
      previousBottom = box.bottom;
    }
    return found;
  });

for (const view of VIEWS) {
  test(`Assign training, ${view.name}: every label is above its own field`, async ({ page }) => {
    await openTraining(page, view);
    await page.getByRole("button", { name: "Assign training", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Assign training" });
    await expect(dialog.locator("select")).toHaveCount(3);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${view.name}.png`, animations: "disabled" });
    expect(await misplaced(dialog)).toEqual([]);
  });

  test(`Assign training, ${view.name}: Cancel closes without saving and gives focus back`, async ({ page }) => {
    await openTraining(page, view);
    const opener = page.getByRole("button", { name: "Assign training", exact: true });
    // Only the training lines: messages and reminders go on saving by themselves.
    const stored = () => page.evaluate(() => {
      const lines = JSON.parse(localStorage.getItem("complyra-v2-meta")!).db.trainingRequirements;
      if (!Array.isArray(lines)) throw new Error("The demo's training lines were not found");
      return JSON.stringify(lines);
    });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Assign training" });
    const [staff, site] = [dialog.locator("select").nth(0), dialog.locator("select").nth(1)];
    await staff.selectOption({ index: 1 });
    await site.selectOption({ index: 1 });
    const submit = dialog.getByRole("button", { name: "Generate checklist" });
    await expect(submit).toBeEnabled();
    const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
    await expect(cancel).toBeVisible();
    // The laid-out height: the dialog is still scaling up as it opens.
    for (const button of [cancel, submit])
      expect(await button.evaluate((el) => (el as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(48);
    const before = await stored();
    await cancel.click();
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(await stored()).toBe(before);
    await expect(page.getByText("Training assigned.")).toHaveCount(0);
    // Opened again, it starts empty: nothing was kept.
    await opener.click();
    await expect(staff).toHaveValue("");
    await expect(submit).toBeDisabled();
  });
}

test("The other Training dialogs: every label is above its own field", async ({ page }) => {
  await openTraining(page, VIEWS[0]);
  await page.getByRole("region", { name: "Not cleared to work alone" }).getByRole("button", { name: "Open profile" }).first().click();
  // That person has no lines yet: generating them also proves the form still saves.
  await page.getByRole("button", { name: "Assign training", exact: true }).click();
  const assign = page.getByRole("dialog", { name: "Assign training" });
  await assign.locator("select").nth(0).selectOption({ label: "Sarah Mitchell" });
  await assign.locator("select").nth(1).selectOption({ label: "Cedar House" });
  await assign.getByRole("button", { name: "Generate checklist" }).click();
  await expect(page.getByText("Training assigned.")).toBeVisible();
  await expect(assign).toHaveCount(0);
  // Initialing a line asks for a signature first, once.
  await page.getByRole("button", { name: "Initial", exact: true }).first().click();
  for (const part of ["Your signature", "Your initials"])
    await page.getByRole("tablist", { name: part }).getByRole("tab", { name: "Type" }).click();
  await page.locator(".sig-consent input").check();
  await page.getByRole("button", { name: "Adopt signature" }).click();
  await expect(page.getByRole("dialog", { name: "Initial training line" }).locator("form")).toBeVisible();
  await page.keyboard.press("Escape");
  for (const [button, title] of [
    ["Initial", "Initial training line"],
    ["N/A", "Mark line N/A"],
    ["Log session", "Log training session"],
  ]) {
    await page.getByRole("button", { name: button, exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog.locator("form")).toBeVisible();
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${button.replace(/\W/g, "")}.png`, animations: "disabled" });
    expect.soft(await misplaced(dialog), title).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
});
