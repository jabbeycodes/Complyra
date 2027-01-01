import { test, expect, type Page } from "./fixtures";
import { mkdirSync } from "node:fs";

/**
 * Leaving a half-typed tracker entry asks first, at a desk and on a phone:
 * the tracker tabs and the chart's own Back button. An untouched or saved
 * form never asks.
 */
const SHOTS = process.env.WALKTHROUGH_DIR ?? "playwright-report/screenshots";

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  // Let the dialog finish fading in, so the picture shows it.
  await page.evaluate(() => Promise.allSettled(document.getAnimations()
    .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished)));
  await page.screenshot({ path: `${SHOTS}/tracker-leave-${name}.png` });
}

async function openChart(page: Page, width: number) {
  await page.setViewportSize({ width, height: width > 600 ? 1050 : 780 });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  if (width > 600) {
    await page.getByRole("button", { name: "Individuals", exact: true }).click();
  } else {
    const picker = page.getByText("Select your home");
    const people = page.getByRole("button", { name: "People", exact: true });
    await picker.or(people).first().waitFor({ timeout: 30_000 });
    if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).click();
    await people.click();
  }
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  const chart = page.locator(".individual-chart");
  await expect(chart.getByRole("heading", { name: "Trackers and logs" })).toBeVisible();
  return chart;
}

for (const width of [1440, 390, 320]) {
  test(`an unsaved tracker entry asks before it is left at ${width}px`, async ({ page }) => {
    const chart = await openChart(page, width);
    const widget = chart.locator(".health-track-widget");
    const tab = (name: string) => widget.getByRole("tab", { name, exact: true });
    const ask = page.getByRole("alertdialog", { name: "Discard this entry?" });

    // Untouched: straight through, no question.
    await tab("Elimination").click();
    await tab("Weight").click();
    await expect(tab("Weight")).toHaveAttribute("aria-selected", "true");
    await expect(ask).toHaveCount(0);

    const weight = widget.getByLabel("Weight (lb)");
    await weight.fill("154.5");
    await tab("Vitals").click();
    await expect(ask).toBeVisible();
    await expect(tab("Weight")).toHaveAttribute("aria-selected", "true");
    for (const name of ["Keep editing", "Discard entry"]) {
      const button = ask.getByRole("button", { name });
      // The dialog grows as it fades in, so wait for its final size.
      await expect
        .poll(async () => (await button.boundingBox())!.height, { message: `${name} is a full-size target` })
        .toBeGreaterThanOrEqual(48);
      const box = (await button.boundingBox())!;
      expect(box.x + box.width, `${name} is on the screen`).toBeLessThanOrEqual(width);
    }
    await shot(page, `${width}-asks`);
    await ask.getByRole("button", { name: "Keep editing" }).click();
    await expect(ask).toHaveCount(0);
    await expect(weight).toHaveValue("154.5");
    await expect(weight).toBeFocused();
    await expect(weight).toBeInViewport();
    await shot(page, `${width}-kept`);

    // Escape is Keep editing; after it the tabs still work from the keyboard.
    await tab("Weight").focus();
    await page.keyboard.press("ArrowRight");
    await expect(ask).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(ask).toHaveCount(0);
    await expect(weight).toBeFocused();
    await expect(tab("Weight")).toHaveAttribute("tabindex", "0");

    // The chart's Back button unmounts the form as well.
    const back = chart.getByRole("button", { name: /^Back to / });
    await back.click();
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Keep editing" }).click();
    // Until the question has finished fading out, it swallows the next press,
    // and Playwright cannot tell: the button under it already looks clickable.
    await expect(ask).toHaveCount(0);
    await expect(weight).toHaveValue("154.5");

    // Saved: never asks.
    await widget.getByRole("button", { name: "Add record" }).click();
    await expect(widget.getByRole("status")).toContainText("Saved:");
    await tab("Vitals").click();
    await expect(tab("Vitals")).toHaveAttribute("aria-selected", "true");
    await expect(ask).toHaveCount(0);

    // Discard: moves on with an empty form, and nothing is recorded.
    const saved = await widget.locator(".health-entry").count();
    await widget.getByLabel("Pulse").first().fill("72");
    await tab("Elimination").click();
    await ask.getByRole("button", { name: "Discard entry" }).click();
    await expect(tab("Elimination")).toHaveAttribute("aria-selected", "true");
    await expect(tab("Elimination")).toBeFocused();
    await expect(ask).toHaveCount(0);
    await shot(page, `${width}-discarded`);
    await tab("Vitals").click();
    await expect(widget.getByLabel("Pulse").first()).toHaveValue("");
    await expect(widget.locator(".health-entry")).toHaveCount(saved);

    await widget.getByLabel("Pulse").first().fill("72");
    await back.click();
    await ask.getByRole("button", { name: "Discard entry" }).click();
    await expect(chart).toHaveCount(0);
  });
}
