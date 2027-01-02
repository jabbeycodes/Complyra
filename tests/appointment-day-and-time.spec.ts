import { test, expect, type Locator, type Page } from "./fixtures";

/**
 * X9: a day clicked on the Appointments calendar fills the open New
 * appointment form, and Start/End take a typed time. The layout of the
 * settled forms is held by chart-upload-forms-layout; this follows the
 * behaviour in a real browser and measures the time field's error state.
 */
const ELLIS = "/#/plans/00000000-0000-4000-8000-000000000101";
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/x9-${name}.png` });

async function signIn(page: Page, mode: "mobile" | "desktop", path: string) {
  await page.addInitScript((value) => localStorage.setItem("complyrer.viewMode", value), mode);
  await page.goto(path);
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("cameron.price");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const house = page.getByRole("button", { name: /Cedar House/ }).first();
  await page.locator("main h1, .topbar").or(page.getByText("Select your home")).first().waitFor({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  if (await page.getByText("Select your home").isVisible()) await house.click();
  await page.goto(path);
}

/** The unreadable-time message sits under its field, inside the form, with nothing pushed off the page. */
async function expectErrorFits(page: Page, form: Locator, message: string) {
  const error = form.locator(".field-error");
  await expect(error).toHaveText(message);
  await expect(error.locator("svg")).toBeVisible();
  // The box itself is marked too, against the host form's own border rule.
  const border = (field: string) => form.getByLabel(field).evaluate((el) => getComputedStyle(el).borderTopColor);
  await expect.poll(() => border("Start")).not.toBe(await border("End"));
  const at = (await error.boundingBox())!;
  const box = (await form.boundingBox())!;
  const input = (await form.getByLabel("Start").boundingBox())!;
  expect(at.y).toBeGreaterThanOrEqual(input.y + input.height - 0.5);
  expect(at.x).toBeGreaterThanOrEqual(box.x - 0.5);
  expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}

async function typeTimes(page: Page, form: Locator, widths: readonly number[], name: string) {
  const start = form.getByLabel("Start");
  const centre = () => start.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await start.fill("2:4");
  await start.blur();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await centre();
    await expectErrorFits(page, form, "Enter a time like 2:45 PM or 14:45.");
    await shot(page, `${width}-${name}-error`);
  }
  // No AM or PM: asked, never guessed, and nothing saves until it is answered.
  await start.fill("2:45");
  await start.blur();
  const answers = form.getByRole("group", { name: "Is 2:45 AM or PM?" }).getByRole("button");
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await centre();
    await expectErrorFits(page, form, "Is 2:45 AM or PM?");
    await expect(answers).toHaveText(["2:45 AM", "2:45 PM"]);
    const sizes = await answers.evaluateAll((all) =>
      all.map((el) => ({ height: el.getBoundingClientRect().height, spills: el.scrollWidth > el.clientWidth })));
    for (const size of sizes) {
      expect(size.height).toBeGreaterThanOrEqual(48);
      expect(size.spills).toBe(false);
    }
    await shot(page, `${width}-${name}-am-or-pm`);
  }
  expect(await start.evaluate((el: HTMLInputElement) => el.form!.checkValidity())).toBe(false);
  await answers.filter({ hasText: "PM" }).click();
  await expect(start).toHaveValue("2:45 PM");
  await expect(start).toBeFocused();
  await expect(answers).toHaveCount(0);
  await start.fill("2:45 pm");
  await start.blur();
  await expect(start).toHaveValue("2:45 PM");
  await expect(form.locator(".field-error")).toHaveCount(0);
  await form.getByLabel("End").fill("1530");
  await form.getByLabel("End").press("ArrowUp");
  await expect(form.getByLabel("End")).toHaveValue("3:31 PM");
  await form.getByRole("button", { name: "One minute earlier" }).last().click();
  await expect(form.getByLabel("End")).toHaveValue("3:30 PM");
}

/** Escape asks before dropping what was typed; the answer keeps the form or closes it. */
async function escapeAsks(page: Page, form: Locator, answer: "Keep editing" | "Close without saving") {
  await form.getByLabel("Consultant").press("Escape");
  const ask = page.getByRole("alertdialog", { name: "Close without saving?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: answer }).click();
  await expect(ask).toHaveCount(0);
  await expect(form).toHaveCount(answer === "Keep editing" ? 1 : 0);
}

// Three widths in one sign-in: more than one default 30 s budget on a busy runner.
test.slow();

// One sign-in per form and layout; the widths are resized through.
for (const [name, mode, widths] of [
  ["phone", "mobile", [390, 360, 320]],
  ["computer", "desktop", [1280]],
] as const) {
  test.describe(name, () => {
    test.use({ viewport: { width: widths[0], height: 844 } });

    test("clicked days and typed times reach the saved visit", async ({ page }) => {
      await signIn(page, mode, "/#/appointments");
      await page.getByRole("button", { name: "Add appointment" }).click();
      const form = page.locator("form.appointment-form");
      await form.getByLabel("Consultant").fill("Dr. Example");
      await form.getByLabel("Individual").selectOption({ label: "Ellis Hart" });

      // A different day at each width, so every click has to apply.
      for (const [i, width] of widths.entries()) {
        await page.setViewportSize({ width, height: 844 });
        const day = page.getByRole("gridcell", { name: new RegExp(`^September ${24 + i}, 2026,`) });
        await day.click();
        await expect(day).toHaveAttribute("aria-pressed", "true");
        await expect(form.getByLabel("Date")).toHaveValue(`2026-09-${24 + i}`);
        await expect(form.getByLabel("Consultant")).toHaveValue("Dr. Example");
        await shot(page, `${width}-calendar`);
      }

      await typeTimes(page, form, widths, "page");
      await escapeAsks(page, form, "Keep editing");
      await expect(form.getByLabel("Start")).toHaveValue("2:45 PM");
      await form.getByRole("button", { name: "Save appointment" }).click();
      await expect(page.getByText(/^\s*Saved: Dr\. Example with Ellis Hart, .*2:45 PM–3:30 PM/)).toBeVisible();
      await expect(page.getByRole("button", { name: "Add appointment" })).toBeFocused();

      // Looking at other days keeps an edit that is under way, on its own date.
      const card = page.locator("article.appointment-card").filter({ hasText: "Dr. Example" });
      await card.getByRole("button", { name: "Edit", exact: true }).click();
      await form.getByLabel("Reason").fill("Typed, not saved");
      const savedOn = await form.getByLabel("Date").inputValue();
      for (const [i, width] of widths.entries()) {
        await page.setViewportSize({ width, height: 844 });
        await page.getByRole("gridcell", { name: new RegExp(`^September ${10 + i}, 2026,`) }).click();
        await expect(page.locator("#appointments-day-heading")).toContainText(`${10 + i}`);
        await expect(form.getByLabel("Reason")).toHaveValue("Typed, not saved");
        await expect(form.getByLabel("Date")).toHaveValue(savedOn);
        await page.locator("#appointments-day-heading").evaluate((el) => el.scrollIntoView());
        await shot(page, `${width}-edit-kept`);
      }
      await escapeAsks(page, form, "Close without saving");
    });

    test("the chart's appointment form takes the same typed times", async ({ page }) => {
      await signIn(page, mode, ELLIS);
      const health = page.locator("#chart-appointments");
      await health.getByRole("tab", { name: "Appointments" }).click();
      await expect(health.locator("#health-panel-overview")).toHaveCount(0);
      await health.getByRole("button", { name: "New appointment", exact: true }).click();
      await typeTimes(page, health.locator("form.appointment-form"), widths, "chart");
      await escapeAsks(page, health.locator("form.appointment-form"), "Close without saving");
      await expect(health.getByRole("button", { name: "New appointment", exact: true })).toBeFocused();
    });
  });
}
