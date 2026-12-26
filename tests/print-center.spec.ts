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

/** The page's own test browser has no PDF viewer; this shows the dialog as a phone browser with one does. */
const withPdfViewer = (page: Page) =>
  page.addInitScript(() => Object.defineProperty(Navigator.prototype, "pdfViewerEnabled", { get: () => true }));

for (const width of [1440, 390]) {
  test(`T732: what is chosen on the chart and in the library is still chosen after leaving, at ${width}px`, async ({ page }) => {
    await signIn(page, width);
    await openFromMenu(page, "Individuals", width);
    await page.getByRole("button", { name: /Reese Lang/ }).first().click();
    const block = page.getByRole("region", { name: "Clinician monthly packet" });
    await block.getByLabel("Month").selectOption({ label: "July 2026" });

    // Chart to library.
    await openFromMenu(page, "Report Library", width);
    const choices = page.getByRole("region", { name: "Print for" });
    const packet = card(page, "Clinician monthly packet");
    await expect(choices.getByLabel("Home for all reports").locator("option:checked")).toHaveText("Willow House");
    await expect(choices.getByLabel("Individual for all reports").locator("option:checked")).toHaveText("Reese Lang");
    await expect(choices.getByLabel("Month for all reports")).toHaveValue("2026-07");
    await expect(packet.getByLabel("Individual").locator("option:checked")).toHaveText("Reese Lang");

    // Leave, come back, reload: the shared choices and the one report's own.
    await choices.getByLabel("Month for all reports").fill("2026-08");
    await card(page, "Monthly equipment check").getByLabel("Month").fill("2026-06");
    await page.getByRole("tab", { name: "Individual records" }).click();
    await openFromMenu(page, "Individuals", width);
    await expect(choices).toHaveCount(0);
    await openFromMenu(page, "Report Library", width);
    for (const reload of [false, true]) {
      if (reload) await page.reload();
      await expect(choices.getByLabel("Individual for all reports").locator("option:checked")).toHaveText("Reese Lang");
      await expect(packet.getByLabel("Month")).toHaveValue("2026-08");
      await expect(card(page, "Monthly equipment check").getByLabel("Month")).toHaveValue("2026-06");
      await expect(page.getByRole("tab", { name: "Individual records" })).toHaveAttribute("aria-selected", "true");
    }

    // Library to chart.
    await openFromMenu(page, "Individuals", width);
    await page.getByRole("button", { name: /Reese Lang/ }).first().click();
    await expect(block.getByLabel("Month").locator("option:checked")).toHaveText("August 2026");

    // Only the button lets go of them.
    await openFromMenu(page, "Report Library", width);
    const clear = choices.getByRole("button", { name: "Clear choices" });
    expect((await clear.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await choices.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t732-choices-${width}.png` });
    await clear.click();
    await expect(clear).toHaveCount(0);
    await expect(choices.getByLabel("Individual for all reports").locator("option:checked")).toHaveText("Choose in each report");
    await expect(packet.getByLabel("Month")).toHaveValue("2026-09");
    await noSidewaysScroll(page);
  });
}

async function openPhonePacket(page: Page) {
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Report Library/ }).click();
}

test("T732: the phone's library keeps its choices and open report, and says how to let go", async ({ page }) => {
  await signIn(page, 390, "phone");
  await openPhonePacket(page);
  await page.getByRole("button", { name: /^Clinician monthly packet/ }).click();
  const form = page.locator("form.msh-record-card");
  await expect(page.getByRole("button", { name: "Clear choices" })).toHaveCount(0);
  await form.getByLabel("Month").fill("2026-08");

  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "Home", exact: true }).click();
  await expect(form).toHaveCount(0);
  await openPhonePacket(page);
  await expect(form.getByLabel("Month")).toHaveValue("2026-08");
  await expect(page.locator(".msh-print-for")).toContainText("August 2026");

  await page.getByRole("button", { name: "Clear choices" }).click();
  await expect(form.getByLabel("Month")).toHaveValue("2026-09");
  await noSidewaysScroll(page);
});

// 664px is what an iPhone's browser leaves of an 844px screen.
for (const [width, height] of [[390, 844], [390, 664], [760, 900]]) {
  test(`T733: every print control is in reach, and the preview fits, at ${width}x${height}`, async ({ page }) => {
    await withPdfViewer(page);
    await signIn(page, width, "phone");
    await page.setViewportSize({ width, height });
    await openPhonePacket(page);
    await page.getByRole("button", { name: /^Clinician monthly packet/ }).click();
    const form = page.locator("form.msh-record-card");
    const onTop = (el: Element) => {
      const box = el.getBoundingClientRect();
      return [box.top + 4, box.bottom - 4].every((y) => el.contains(document.elementFromPoint(box.left + box.width / 2, y)));
    };
    // As the report opens, before any scrolling.
    for (const control of [
      form.getByLabel("Month"),
      ...["Close", "Preview", "Download", "Print"].map((name) => form.getByRole("button", { name, exact: true })),
    ]) {
      await expect(control).toBeInViewport({ ratio: 1 });
      expect(await control.evaluate(onTop), String(control)).toBe(true);
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t733-form-${width}x${height}.png` });

    await form.getByRole("button", { name: "Preview", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Clinician monthly packet" });
    await expect(dialog.locator(".pdf-page canvas").first()).toBeVisible({ timeout: 30_000 });
    // Its opening movement has to end before it is measured.
    await dialog.evaluate((el) => Promise.all(el.getAnimations().map((one) => one.finished)));
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    for (const name of ["Close dialog", "Open full screen", "Print Clinician monthly packet", "Download Clinician monthly packet", "Larger"]) {
      const button = dialog.getByRole("button", { name, exact: true });
      const at = (await button.boundingBox())!;
      expect(at.height, name).toBeGreaterThanOrEqual(48);
      expect(at.y + at.height, name).toBeLessThanOrEqual(box.y + box.height);
      expect(await button.evaluate(onTop), name).toBe(true);
    }
    // Whole, not clipped by its frame: the end of the document can be scrolled to.
    const doc = (await dialog.locator(".pdf-pages").boundingBox())!;
    const frame = (await dialog.locator(".candidate-preview-frame").boundingBox())!;
    expect(doc.height).toBeGreaterThan(height * 0.4);
    expect(doc.y + doc.height).toBeLessThanOrEqual(frame.y + frame.height + 1);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t733-preview-${width}x${height}.png` });
    await dialog.getByRole("button", { name: "Close dialog" }).click();
    await expect(form).toBeVisible();
  });
}
