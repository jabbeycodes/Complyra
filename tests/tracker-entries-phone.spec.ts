import { test, expect, type Locator, type Page } from "./fixtures";
import { mkdirSync } from "node:fs";

/**
 * X8 on a phone: the Weight tracker, a "no activity" seizure check, and Edit
 * on a personal-funds entry, at the three widths staff use.
 */
const SHOTS = process.env.WALKTHROUGH_DIR ?? "playwright-report/screenshots";

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/x8-${name}.png` });
}

async function signIn(page: Page, width: number) {
  await page.setViewportSize({ width, height: 780 });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const picker = page.getByText("Select your home");
  await picker.or(page.getByRole("button", { name: "People", exact: true })).first().waitFor({ timeout: 30_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).click();
}

async function openChart(page: Page) {
  await page.getByRole("button", { name: "People", exact: true }).click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  const chart = page.locator(".individual-chart");
  await expect(chart.getByRole("heading", { name: "Trackers and logs" })).toBeVisible();
  return chart;
}

async function fits(page: Page, part: Locator) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(wide, "the page does not scroll sideways").toBeLessThanOrEqual(0);
  const off = await part.locator("input, select, button, label, dd, h3, p").evaluateAll((els) =>
    els.filter((el) => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && !el.closest(".ps-table-wrap, [role=tablist]") && (box.left < -0.5 || box.right > window.innerWidth + 0.5);
    }).map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`));
  expect(off, "nothing runs off the screen").toEqual([]);
}

for (const width of [320, 360, 390]) {
  test(`weight and a no-activity check are recorded at ${width}px`, async ({ page }) => {
    await signIn(page, width);
    const chart = await openChart(page);
    const tabs = chart.getByRole("tablist", { name: "Health trackers" });
    const widget = chart.locator(".health-track-widget");

    await tabs.getByRole("tab", { name: "Weight" }).click();
    await widget.getByLabel("Weight (lb)").fill("154.5");
    await widget.getByLabel(/How weighed/).fill("Standing scale");
    await fits(page, widget);
    await shot(page, `${width}-weight-form`);
    await widget.getByRole("button", { name: "Add record" }).click();
    await expect(widget.locator(".health-entry").first()).toContainText("Weight 154.5 lb");
    await expect(widget.getByRole("group", { name: "Weight over time" })).toContainText("154.5 lb");
    await widget.locator(".health-entry").first().scrollIntoViewIfNeeded();
    await fits(page, widget);
    await shot(page, `${width}-weight-saved`);

    await tabs.getByRole("tab", { name: "Seizures" }).click();
    await expect(widget.getByLabel("Type / description")).toBeVisible();
    await widget.getByLabel("Seizure or no activity").selectOption("no activity");
    await expect(widget.getByLabel("Type / description")).toHaveCount(0);
    await fits(page, widget);
    await shot(page, `${width}-seizure-form`);
    await widget.getByRole("button", { name: "Add record" }).click();
    await expect(widget.locator(".health-entry").first()).toContainText("No seizure activity observed");
  });

  test(`the phone Health row keeps the last seizure in view at ${width}px`, async ({ page }) => {
    await signIn(page, width);
    await page.getByRole("button", { name: /^Health/ }).first().click();
    await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
    const row = page.getByRole("button", { name: /^Log Seizures for/ });
    await row.click();
    const sheet = page.locator(".msh-health-sheet");
    await sheet.getByLabel("Seizure or no activity").click();
    await page.getByRole("option", { name: "no activity" }).click();
    await expect(sheet.getByLabel("Type / description")).toHaveCount(0);
    await fits(page, sheet);
    await shot(page, `${width}-phone-seizure-sheet`);
    await sheet.getByRole("button", { name: "Save entry" }).click();
    await expect(row).toContainText("No seizure activity observed");
    await expect(row).toContainText(/Last seizure /);
    await row.scrollIntoViewIfNeeded();
    const cut = await row.locator(".msh-track-detail").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(cut, "the line wraps rather than being cut").toBeLessThanOrEqual(1);
    await fits(page, page.locator(".msh-track-sheet"));
    await shot(page, `${width}-phone-health-row`);
  });

  test(`a personal-funds entry is edited at ${width}px`, async ({ page }) => {
    await signIn(page, width);
    const chart = await openChart(page);
    const card = chart.locator(".personal-spending");
    const edit = card.getByRole("button", { name: "Edit", exact: true }).first();
    await edit.scrollIntoViewIfNeeded();
    // Each action owns its own 48px: a tap on Edit must never land on Void.
    const row = card.locator("tr", { has: page.getByRole("button", { name: "Edit", exact: true }) }).first();
    const [a, b] = await Promise.all(["Edit", "Void"].map((name) => row.getByRole("button", { name, exact: true }).boundingBox()));
    for (const box of [a!, b!]) {
      expect(box.width).toBeGreaterThanOrEqual(48);
      expect(box.height).toBeGreaterThanOrEqual(48);
    }
    expect(a!.x + a!.width <= b!.x + 0.5 || a!.y + a!.height <= b!.y + 0.5, "Edit and Void do not overlap").toBe(true);
    await shot(page, `${width}-spending-ledger`);

    await edit.click();
    const form = card.getByRole("region", { name: "Edit entry" });
    await expect(form.getByRole("heading")).toBeInViewport();
    await fits(page, form);
    await shot(page, `${width}-spending-edit`);
    await form.getByRole("button", { name: "Save changes" }).click();
    await expect(form.getByRole("alert")).toBeInViewport();
    await shot(page, `${width}-spending-refused`);

    await form.getByLabel("Note (optional)").fill("Checked against the receipt");
    await form.getByLabel("Reason for the change").fill("Added a note");
    await form.getByRole("button", { name: "Save changes" }).click();
    await expect(card.getByText(/^Entry updated/)).toBeInViewport();
    await fits(page, card);
    await shot(page, `${width}-spending-saved`);
  });
}

test("the Weight tab shows the change from a weight taken with vitals at 320px", async ({ page }) => {
  await signIn(page, 320);
  const chart = await openChart(page);
  const tabs = chart.getByRole("tablist", { name: "Health trackers" });
  const widget = chart.locator(".health-track-widget");
  await tabs.getByRole("tab", { name: "Vitals" }).click();
  await widget.getByLabel("Weight (lb)").fill("152");
  await widget.getByLabel("Time", { exact: true }).fill("07:00");
  await widget.getByRole("button", { name: "Add record" }).click();
  await expect(widget.getByRole("status")).toContainText("Saved:");
  await tabs.getByRole("tab", { name: "Weight" }).click();
  const trend = widget.getByRole("group", { name: "Weight over time" });
  await expect(trend).toContainText("152 lb · recorded with vitals");
  await widget.getByLabel("Weight (lb)").fill("154.5");
  await widget.getByLabel("Time", { exact: true }).fill("08:00");
  await widget.getByRole("button", { name: "Add record" }).click();
  await expect(trend).toContainText(/154\.5 lb · up 2\.5 lb since/);
  for (const name of ["Edit", "Void"]) {
    const box = await widget.locator(".health-entry").first().getByRole("button", { name, exact: true }).boundingBox();
    expect(Math.min(box!.width, box!.height), `${name} is a full-size target`).toBeGreaterThanOrEqual(48);
  }
  await trend.scrollIntoViewIfNeeded();
  await fits(page, widget);
  await shot(page, "320-weight-trend");
});

for (const width of [320, 390]) {
  test(`the chart's tracker form can be cancelled at ${width}px`, async ({ page }) => {
    await signIn(page, width);
    const chart = await openChart(page);
    const tabs = chart.getByRole("tablist", { name: "Health trackers" });
    const widget = chart.locator(".health-track-widget");
    for (const [tab, field, value] of [
      ["Weight", "Weight (lb)", "154.5"],
      ["Elimination", "Color", "Brown"],
      ["Vitals", "Pulse", "72"],
    ]) {
      await tabs.getByRole("tab", { name: tab, exact: true }).click();
      const cancel = widget.getByRole("button", { name: "Cancel changes" });
      await expect(cancel).toBeDisabled();
      const saved = await widget.locator(".health-entry").count();
      const input = widget.getByLabel(field, { exact: true });
      await input.fill(value);
      await expect(cancel).toBeEnabled();
      const box = (await cancel.boundingBox())!;
      expect(Math.min(box.width, box.height), "Cancel is a full-size target").toBeGreaterThanOrEqual(48);
      await cancel.scrollIntoViewIfNeeded();
      await fits(page, widget);
      await shot(page, `${width}-${tab.toLowerCase()}-cancel`);

      await cancel.click();
      const ask = page.getByRole("alertdialog", { name: "Clear this entry without saving?" });
      await expect(ask).toBeVisible();
      // Let the dialog finish fading in, so the picture shows it.
      await page.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished)));
      await shot(page, `${width}-${tab.toLowerCase()}-cancel-asks`);
      await page.keyboard.press("Escape");
      await expect(ask).toHaveCount(0);
      await expect(input).toHaveValue(value);

      await cancel.click();
      await ask.getByRole("button", { name: "Clear without saving" }).click();
      // A press is dropped while the question fades, so wait until it has gone.
      await expect(ask).toHaveCount(0);
      await expect(input).toHaveValue("");
      await expect(cancel).toBeDisabled();
      await expect(widget.getByRole("status")).toContainText("Nothing was saved");
      expect(await widget.locator("form").first().evaluate((form) => form.contains(document.activeElement)), "focus stays in the form").toBe(true);
      expect(await widget.locator(".health-entry").count()).toBe(saved);
      await shot(page, `${width}-${tab.toLowerCase()}-cancelled`);
    }
    await tabs.getByRole("tab", { name: "Elimination" }).click();
    await expect(widget.getByRole("combobox", { name: "Type", exact: true }).locator("option")).toHaveText(["—", "Bowel", "Urination", "Emesis"]);
  });

  test(`Weight is logged from the phone Health list at ${width}px`, async ({ page }) => {
    await signIn(page, width);
    await page.getByRole("button", { name: /^Health/ }).first().click();
    await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
    const list = page.getByRole("list", { name: "Health trackers" });
    const row = list.getByRole("button", { name: /^Log Weight for/ });
    await expect(row).toBeVisible();
    await fits(page, list);
    await shot(page, `${width}-phone-weight-row`);
    await row.click();
    const sheet = page.locator(".msh-health-sheet");
    await sheet.getByLabel("Weight (lb)").fill("154.5");
    await fits(page, sheet);
    await shot(page, `${width}-phone-weight-sheet`);
    await sheet.getByRole("button", { name: "Save entry" }).click();
    await expect(row).toContainText("Weight 154.5 lb");

    await page.getByRole("button", { name: /^Log Elimination for/ }).click();
    await sheet.getByRole("combobox", { name: "Type", exact: true }).click();
    await expect(page.getByRole("option", { name: "Bowel", exact: true })).toBeVisible();
    await expect(page.getByRole("option", { name: "Urination", exact: true })).toBeVisible();
    await shot(page, `${width}-phone-elimination-options`);
  });
}
