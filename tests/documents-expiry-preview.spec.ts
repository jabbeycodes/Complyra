import { jsPDF } from "jspdf";
import { test, expect, type Page } from "./fixtures";

/**
 * T785: a filed document says what it is and when it expires, its preview
 * always closes, and Print never fails in silence.
 */
async function openDocuments(page: Page, view: "desktop" | "mobile") {
  await page.addInitScript((mode) => {
    localStorage.setItem("complyrer.viewMode", mode);
    Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true });
  }, view);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Username")).toHaveCount(0);
  await showDocuments(page);
}

async function showDocuments(page: Page) {
  await page.evaluate(() => void (location.hash = "#/documents"));
  await expect(page.getByLabel("Search documents")).toBeVisible();
}

async function startFiling(page: Page, words: string) {
  await page.getByRole("button", { name: "Add document", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Add a document" });
  await form.getByLabel("Program site").selectOption({ label: "Cedar House" });
  await form.getByLabel("Individual", { exact: true }).selectOption({ label: "Ellis Hart" });
  const pdf = new jsPDF();
  pdf.text(words, 20, 20);
  await form.getByLabel("Choose sample PDF").setInputFiles({
    name: "scan-0042.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf.output("arraybuffer")),
  });
  await form.getByLabel("Requirement", { exact: true }).fill("Read this document");
  return form;
}

const save = (form: ReturnType<Page["getByRole"]>) => form.getByRole("button", { name: "Save draft for review" }).click();

for (const [name, view, viewport] of [
  ["desktop", "desktop", { width: 1440, height: 1050 }],
  ["phone", "mobile", { width: 390, height: 844 }],
] as const) {
  test(`a consent form keeps its own name and expiry, previews, closes and prints plainly (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openDocuments(page, view);
    const form = await startFiling(page, "Consent for Photographs");
    await form.getByLabel("What is this document?").selectOption("other");
    await form.getByLabel("Document name").fill("Photo consent");
    await form.getByLabel(/^Expiry date/).fill("2035-06-30");
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t785-form-${name}.png` });
    await save(form);
    await expect(form).toHaveCount(0);
    await showDocuments(page);

    // Found by its expiry, and listed as itself.
    await page.getByLabel("Search documents").fill("June 2035");
    const rows = page.locator("tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Photo consent");
    await expect(rows).toContainText("Expires Jun 30, 2035");
    await expect(rows).not.toContainText("PCSP");
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t785-list-${name}.png` });

    await rows.getByRole("button", { name: "Open Photo consent v1 draft" }).click();
    const record = page.getByRole("dialog", { name: "Document record & history" });
    await expect(record.locator(".document-expiry")).toContainText("Expires Jun 30, 2035");
    const previewButton = record.getByRole("button", { name: /^Preview / });
    const preview = page.getByRole("dialog", { name: "Photo consent" });

    // Escape closes it even after a click inside the document.
    await previewButton.click();
    await expect(preview.locator(".document-expiry")).toContainText("Expires Jun 30, 2035");
    await expect(preview.locator("iframe")).toBeVisible();
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t785-preview-${name}.png` });
    await preview.locator("iframe").click();
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("IFRAME");
    await page.keyboard.press("Escape");
    await expect(preview).toHaveCount(0);
    await expect(previewButton).toBeFocused();

    // So does the close button, and focus comes back to Preview.
    await previewButton.click();
    await preview.locator("iframe").click();
    await preview.getByRole("button", { name: "Close dialog" }).click();
    await expect(preview).toHaveCount(0);
    await expect(previewButton).toBeFocused();

    // Pop-ups refused: said plainly, with no hidden print frame, and the app still answers.
    await page.evaluate(() => { window.open = () => null; });
    await record.getByRole("button", { name: /^Print / }).click();
    await expect(record.getByRole("alert")).toContainText("Nothing was printed. Your browser blocked the print page.");
    await expect(page.locator("body > iframe")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t785-print-blocked-${name}.png` });
    await page.keyboard.press("Escape");
    await expect(record).toHaveCount(0);
  });
}

test("a consent form cannot be filed as a PCSP unnoticed, and one already filed that way says so", async ({ page }) => {
  await openDocuments(page, "desktop");
  const form = await startFiling(page, "Consent for Photographs");
  // Nothing is assumed: the kind has to be chosen.
  await save(form);
  await expect(form).toBeVisible();
  await form.getByLabel("What is this document?").selectOption("pcsp");
  await expect(form.getByRole("alert")).toContainText("it reads like a consent form, not a person-centered plan (PCSP)");
  await save(form);
  await expect(form).toBeVisible();
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t785-mismatch-form.png` });
  await form.getByLabel("I checked. This file is the PCSP.").check();
  await save(form);
  await expect(form).toHaveCount(0);

  await showDocuments(page);
  await page.getByRole("button", { name: "Open Ellis Hart · PCSP 2026 v4 draft", exact: true }).click();
  const record = page.getByRole("dialog", { name: "Document record & history" });
  await expect(record.getByText("Expiry date not recorded")).toBeVisible();
  await record.getByRole("button", { name: /^Preview / }).click();
  const preview = page.getByRole("dialog", { name: "Ellis Hart · PCSP 2026" });
  await expect(preview.getByRole("alert")).toContainText("it reads like a consent form");
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t785-mismatch-preview.png` });
  await page.keyboard.press("Escape");
  const download = page.waitForEvent("download");
  await record.getByRole("button", { name: /^Download / }).click();
  await download;
  await expect(record.getByRole("status")).toContainText("Downloaded. Check this file: it reads like a consent form");
});
