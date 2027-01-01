/** Issue #96 — a manager reads the month, writes the summary, signs it, and it stays signed. */
import { test, expect, type Page } from "./fixtures";
test.setTimeout(60_000);
const CHART = "#/plans/00000000-0000-4000-8000-000000000101";

async function openReport(page: Page) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("dialog", { name: "Interactive demo tour" }).waitFor({ state: "visible", timeout: 3_000 }).catch(() => undefined);
  await page.keyboard.press("Escape");
  await page.evaluate((to) => void (location.hash = to), CHART);
  await page.getByRole("button", { name: "Open monthly report" }).click();
  const report = page.getByRole("region", { name: "Monthly report" });
  // The seeded approved plan covers 2026; the default current month may be later.
  await report.getByLabel("Report month").fill("2026-09");
  await expect(report.getByRole("heading", { name: "Data collection monthly summary note" })).toBeVisible({ timeout: 15_000 });
  return report;
}

for (const width of [1280, 390]) {
  test(`write and sign the monthly summary at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const report = await openReport(page);
    const words = report.getByLabel(/Describe the Individual/);
    await words.fill("Practised the community goal each week.");
    // Closing with words not saved asks first.
    await report.getByRole("button", { name: "Close report" }).click();
    const ask = page.getByRole("dialog").or(page.getByRole("alertdialog"));
    await expect(ask).toContainText("Leave without saving the summary?");
    await page.keyboard.press("Escape");
    await expect(ask).toHaveCount(0);
    await expect(words).toHaveValue("Practised the community goal each week.");

    await report.getByRole("button", { name: /^Save/ }).click();
    await report.getByRole("button", { name: /^Sign/ }).click();
    await expect(ask).toContainText("summary?");
    await ask.getByRole("button", { name: /Sign/ }).click();
    await expect(report.getByRole("button", { name: /Re-open/ })).toBeVisible();
    await expect(words).toHaveCount(0);
    await expect(report).toContainText("Practised the community goal each week.");
    if (process.env.WALKTHROUGH_DIR) await report.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/monthly-report-${width}.png` });

    const file = page.waitForEvent("download");
    await report.getByRole("button", { name: /Download/ }).first().click();
    expect((await file).suggestedFilename()).toMatch(/\.pdf$/);

    for (const button of await report.getByRole("button").all()) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}

for (const width of [1280, 390]) {
  test(`a half-written shift note and summary are both kept at ${width}px`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    const report = await openReport(page);
    const notes = page.locator("#chart-shift-notes");
    const ask = page.getByRole("alertdialog");
    const answer = async (title: string, name: string) => {
      await page.getByRole("alertdialog", { name: title }).getByRole("button", { name, exact: true }).click();
      await expect(page.locator(".modal-backdrop")).toHaveCount(0);
    };
    await notes.getByRole("button", { name: "New shift note" }).click();
    const note = page.getByLabel("Progress note", { exact: true });
    const summary = report.getByLabel(/Describe the Individual/);
    await note.fill("Made breakfast with one reminder");
    await summary.fill("Practised the community goal each week.");
    const bothKept = async () => {
      await expect(note).toHaveValue("Made breakfast with one reminder");
      await expect(summary).toHaveValue("Practised the community goal each week.");
    };

    // Each way out of the page asks about each of them, and keeping one keeps both.
    for (const leave of [
      () => page.locator(".individual-chart").getByRole("button", { name: /^Back to / }).click(),
      () => page.goBack(),
    ]) {
      await leave();
      // The next question follows at once, so wait on it and not on the one before it.
      await expect(ask).toBeVisible();
      const noteFirst = (await ask.textContent())!.includes("Discard this shift note?");
      await ask.getByRole("button", { name: noteFirst ? "Discard note" : "Leave without saving", exact: true }).click();
      await answer(noteFirst ? "Leave without saving the summary?" : "Discard this shift note?", "Keep editing");
      await expect(page.locator(".individual-chart")).toBeVisible();
      await bothKept();
    }

    // Closing the report asks about the summary only.
    await report.getByRole("button", { name: "Close report" }).click();
    await answer("Leave without saving the summary?", "Leave without saving");
    await expect(report).toHaveCount(0);
    await expect(note).toHaveValue("Made breakfast with one reminder");
    await notes.getByRole("button", { name: "Cancel", exact: true }).click();
    await answer("Discard this shift note?", "Discard note");

    // Picking another shift does not take away a note being edited.
    await notes.getByRole("button", { name: "Edit", exact: true }).first().click();
    await note.fill("Corrected words, not saved");
    const shift = notes.locator(".isp-shift-filter select");
    for (const option of (await shift.locator("option").allTextContents()).slice(1)) {
      await shift.selectOption(option);
      await expect(note, option).toHaveValue("Corrected words, not saved");
    }
    if (process.env.WALKTHROUGH_DIR) await notes.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/note-kept-${width}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}
