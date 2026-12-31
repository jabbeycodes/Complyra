import { readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";

/** T689: the one or two page emergency sheet on the chart, and the fields it needs. */
async function openChart(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 10_000 });
  if (width < 800) await page.getByRole("button", { name: "Open navigation" }).first().click();
  await page.getByRole("button", { name: "Individuals", exact: true }).first().click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  await expect(page.getByRole("region", { name: "Emergency sheet" })).toBeVisible();
}

async function downloadText(page: Page) {
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download emergency sheet" }).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toMatch(/^emergency-sheet-ellis-hart-\d{4}-\d{2}-\d{2}\.pdf$/);
  return readFileSync(await file.path(), "latin1");
}

for (const width of [1440, 390]) {
  test(`T689: the emergency sheet downloads and fits the screen at ${width}px`, async ({ page }) => {
    await openChart(page, width);
    const block = page.getByRole("region", { name: "Emergency sheet" });
    await expect(block).toContainText("Not recorded yet:");
    await expect(block).toContainText("Code status");
    for (const name of ["Print emergency sheet", "Download emergency sheet"]) {
      const box = (await block.getByRole("button", { name }).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(48);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    const text = await downloadText(page);
    expect(text).toContain("Emergency information sheet");
    expect(text).toContain("Tree nuts");
    expect(text).toContain("Page 1 of 1");
    await expect(block.getByRole("status")).toHaveText("Downloaded.");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await block.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t689-block-${width}.png` });
  });
}

for (const width of [1440, 390]) {
  test(`T824: Cancel changes puts the cover page back at ${width}px`, async ({ page }) => {
    await openChart(page, width);
    // The chart's supply counts have their own "Cancel changes" (T833).
    const cover = page.locator("#chart-cover-page");
    const kept = cover.getByLabel("Where the signed order is kept");
    const cancel = cover.getByRole("button", { name: "Cancel changes" });
    const before = await kept.inputValue();
    await expect(cancel).toBeDisabled();
    await kept.fill("Typed by mistake");
    await expect(cancel).toBeEnabled();
    expect((await cancel.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await cancel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR ?? "playwright-report/screenshots"}/t824-cover-${width}.png` });
    await cancel.click();
    await expect(kept).toHaveValue(before);
    await expect(cover.getByText("Changes cancelled.")).toBeVisible();
    await expect(cancel).toBeDisabled();
  });
}

test("T689: code status and allergy severity are recorded on the chart and reach the sheet", async ({ page }) => {
  await openChart(page, 1440);
  await page.getByLabel("Code status").selectOption({ label: "DNR: Do not resuscitate" });
  await page.getByLabel("Where the signed order is kept").fill("Red folder by the front door");
  await page.getByRole("button", { name: "Save cover page" }).click();
  await expect(page.getByText("Cover page saved and checked")).toBeVisible();
  await page.getByRole("button", { name: "Edit allergies" }).click();
  await page.getByRole("form", { name: "Edit allergies" }).getByLabel("Severity").selectOption("severe");
  await page.getByRole("button", { name: "Save allergies" }).click();
  await expect(page.getByText("(active, severe)")).toBeVisible();
  const block = page.getByRole("region", { name: "Emergency sheet" });
  await expect(block).not.toContainText("Code status");
  await expect(block).not.toContainText("Severity");
  const text = await downloadText(page);
  expect(text).toContain("DNR: Do not resuscitate");
  expect(text).toContain("Red folder by the front door");
  expect(text).toContain("Severe");
});

for (const width of [1440, 390]) {
  test(`T725: the Report Library warns with the chart's own words at ${width}px`, async ({ page }) => {
    await openChart(page, 1440);
    const warning = await page.getByRole("region", { name: "Emergency sheet" }).locator(".emergency-sheet-state").innerText();
    expect(warning).toContain("Not recorded yet:");
    await page.evaluate(() => localStorage.setItem("complyrer.viewMode", "auto"));
    let card;
    if (width > 800) {
      await page.getByRole("button", { name: "Report Library" }).click();
      card = page.locator(".report-card", { has: page.getByRole("heading", { name: "Emergency sheet", exact: true }) });
      await card.getByLabel("Individual").selectOption({ label: "Ellis Hart" });
    } else {
      await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "mobile"));
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      const more = page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true });
      const house = page.getByRole("button", { name: /Cedar House/ }).first();
      await more.waitFor();
      if (await page.getByText("Select your home").isVisible()) await house.click();
      await more.click();
      await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Report Library/ }).click();
      await page.getByRole("button", { name: /^Emergency sheet/ }).click();
      card = page.locator(".msh-record-card");
      await expect(card).toContainText("Ellis Hart");
    }
    await expect(card.locator(".emergency-sheet-state")).toHaveText(warning);
    await card.scrollIntoViewIfNeeded();
    await card.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t725-library-${width}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}
