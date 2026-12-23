import { readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";

/** T690 clinician packet, T691 report print center, T701 a print button that always comes back. */
async function signIn(page: Page, width: number, view: "desktop" | "phone" = "desktop") {
  await page.setViewportSize({ width, height: 900 });
  if (view === "desktop") await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

async function openFromMenu(page: Page, name: string, width: number) {
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 10_000 });
  if (width < 800) await page.getByRole("button", { name: "Open navigation" }).first().click();
  await page.getByRole("button", { name, exact: true }).first().click();
}

const card = (page: Page, title: string) =>
  page.locator(".report-card", { has: page.getByRole("heading", { name: title, exact: true }) });

const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

for (const width of [1440, 390]) {
  test(`T691: one choice of home, Individual and month reaches every report at ${width}px`, async ({ page }) => {
    await signIn(page, width);
    await openFromMenu(page, "Report Library", width);
    const choices = page.getByRole("region", { name: "Print for" });
    await choices.getByLabel("Individual for all reports").selectOption({ label: "Reese Lang" });
    await choices.getByLabel("Month for all reports").fill("2026-08");
    await expect(choices.getByLabel("Home for all reports").locator("option:checked")).toHaveText("Willow House");

    const packet = card(page, "Clinician monthly packet");
    await expect(packet.getByLabel("Individual").locator("option:checked")).toHaveText("Reese Lang");
    await expect(packet.getByLabel("Month")).toHaveValue("2026-08");
    await expect(card(page, "Monthly home safety check").getByLabel("Home").locator("option:checked")).toHaveText("Willow House");
    await expect(card(page, "Monthly home safety check").getByLabel("Month")).toHaveValue("2026-08");

    // "Choose in each report" lets go of the shared home and person.
    await choices.getByLabel("Home for all reports").selectOption({ label: "Choose in each report" });
    await expect(card(page, "Monthly home safety check").getByLabel("Home").locator("option:checked")).not.toHaveText("Willow House");
    await expect(packet.getByLabel("Individual").locator("option:checked")).not.toHaveText("Reese Lang");
    await choices.getByLabel("Individual for all reports").selectOption({ label: "Reese Lang" });
    await expect(packet.getByLabel("Individual").locator("option:checked")).toHaveText("Reese Lang");

    // One report can still be changed on its own.
    await packet.getByLabel("Month").fill("2026-09");
    await expect(card(page, "Monthly home safety check").getByLabel("Month")).toHaveValue("2026-08");

    for (const name of ["Preview", "Print", "Download PDF"]) {
      const box = (await packet.getByRole("button", { name, exact: true }).boundingBox())!;
      expect(box.height, name).toBeGreaterThanOrEqual(48);
      expect(box.x + box.width, name).toBeLessThanOrEqual(width);
    }
    await noSidewaysScroll(page);

    const waiting = page.waitForEvent("download");
    await packet.getByRole("button", { name: "Download PDF" }).click();
    const file = await waiting;
    expect(file.suggestedFilename()).toBe("clinician-packet-reese-lang-2026-09.pdf");
    const text = readFileSync(await file.path(), "latin1");
    expect(text).toContain("Clinician review");
    expect(text).toMatch(/Page 1 of \d+/);
    await expect(packet.getByRole("status")).toContainText(/Downloaded\. \d+ pages\./);

    await packet.getByRole("button", { name: "Preview" }).click();
    const dialog = page.getByRole("dialog", { name: "Clinician monthly packet" });
    await expect(dialog).toContainText("clinician-packet-reese-lang-2026-09.pdf");
    await choices.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t691-choices-${width}.png` });
  });

  test(`T690: the clinician packet is on the chart and fits at ${width}px`, async ({ page }) => {
    await signIn(page, width);
    await openFromMenu(page, "Individuals", width);
    await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
    const block = page.getByRole("region", { name: "Clinician monthly packet" });
    await expect(block.getByLabel("Month").locator("option:checked")).toHaveText("September 2026 (so far)");
    await block.getByLabel("Month").selectOption({ label: "August 2026" });
    const button = block.getByRole("button", { name: "Download clinician packet for August 2026" });
    const box = (await button.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(48);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    const waiting = page.waitForEvent("download");
    await button.click();
    expect((await waiting).suggestedFilename()).toBe("clinician-packet-ellis-hart-2026-08.pdf");
    await expect(block.getByRole("status")).toHaveText("Downloaded.");
    await noSidewaysScroll(page);
    await block.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t690-block-${width}.png` });
  });
}

test("T691: the phone's report form fits, and the choices carry over to the next report", async ({ page }) => {
  await signIn(page, 390, "phone");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: /Report Library/ }).first().click();
  await page.getByRole("button", { name: /^Clinician monthly packet/ }).click();
  const form = page.locator("form.msh-record-card");
  await form.getByLabel("Month").fill("2026-08");
  for (const name of ["Close", "Preview", "Download", "Print"]) {
    const box = (await form.getByRole("button", { name, exact: true }).boundingBox())!;
    expect(box.height, name).toBeGreaterThanOrEqual(48);
    expect(box.x + box.width, name).toBeLessThanOrEqual(390);
  }
  await noSidewaysScroll(page);
  const waiting = page.waitForEvent("download");
  await form.getByRole("button", { name: "Download", exact: true }).click();
  expect((await waiting).suggestedFilename()).toMatch(/^clinician-packet-.*-2026-08\.pdf$/);
  await form.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t691-phone-form.png` });
  await form.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: /^Monthly equipment check/ }).click();
  await expect(form.getByLabel("Month")).toHaveValue("2026-08");
});
