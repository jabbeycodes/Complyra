import { jsPDF } from "jspdf";
import { test, expect, type Page } from "./fixtures";

/**
 * T697-T700: what a PCSP review adds is on the chart, proposals read as
 * words, dates carry their year, and a blank file says it is blank.
 */
async function signIn(page: Page, agency = "EVERGREEN-MO", username = "sarah.mitchell") {
  await page.addInitScript(() => {
    localStorage.setItem("complyrer.viewMode", "desktop");
    Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true });
  });
  await page.goto("/");
  await page.getByLabel("Provider code").fill(agency);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".topbar")).toBeVisible();
}

/** The demo ships with document reading off; the operator turns it on for the agency. */
async function turnOnReading(page: Page) {
  await signIn(page, "COMPLYRER-MO", "platform.owner");
  await page.locator(".sidebar").getByRole("button", { name: "AI settings", exact: true }).click();
  const agency = page.getByRole("region", { name: "Agency AI extraction" });
  await agency.getByLabel("Agency", { exact: true }).selectOption({ label: "Evergreen Care · EVERGREEN-MO" });
  await agency.getByLabel("Turn on AI extraction for this agency").check();
  await agency.getByLabel(/I confirm the Google Cloud BAA/).check();
  await agency.getByRole("button", { name: "Save agency settings" }).click();
  await expect(agency).toContainText("Confirmed by");
  await page.getByRole("button", { name: "Your profile" }).click();
  await page.getByRole("dialog", { name: "Your profile" }).getByRole("button", { name: "Sign out" }).click();
}

const pdfFile = (name: string, lines: string[]) => {
  const pdf = new jsPDF();
  if (lines.length > 0) pdf.text(lines, 20, 20);
  return { name, mimeType: "application/pdf", buffer: Buffer.from(pdf.output("arraybuffer")) };
};

test("T697/T698: a diagnosis added from a PCSP is on the chart, and the review says what is left", async ({ page }) => {
  test.setTimeout(90_000);
  await turnOnReading(page);
  await signIn(page);
  await page.getByRole("button", { name: "Document upload", exact: true }).click();
  await page.locator(".doc-form label", { hasText: /^Individual/ }).locator("select").selectOption({ label: "Ellis Hart" });
  await page.getByLabel(/^File \(PDF or DOCX/).setInputFiles(pdfFile("plan.pdf",
    Array.from({ length: 24 }, (_, i) => `Person centered plan line ${i + 1}: supports, outcomes and daily routines.`)));
  await page.getByRole("button", { name: /^Upload / }).click();
  await expect(page.getByRole("heading", { name: "Step 1 · Review proposals" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".doc-item").first()).toBeVisible();
  expect(await page.locator(".doc-item").allInnerTexts()).not.toContainEqual(expect.stringMatching(/\{"|_/));

  await expect(page.getByRole("region", { name: "Extracted document data" })).toContainText("Due Oct 14, 2026");

  const proposals = page.getByRole("region", { name: "Proposed trackable items" });
  await proposals.getByRole("button", { name: "Add item", exact: true }).click();
  await proposals.getByLabel("Kind").selectOption("diagnosis");
  await proposals.getByLabel("Title").fill("Sample condition");
  await proposals.getByRole("button", { name: /^(Add|Save)/ }).last().click();
  const card = proposals.locator(".doc-item", { hasText: "Sample condition" });
  await card.getByRole("button", { name: /^Add/ }).click();
  await expect(card).toContainText("Added to the chart's diagnoses.");

  const status = page.getByRole("region", { name: "What is on Ellis Hart’s chart" });
  await expect(status.locator("li", { hasText: "Diagnoses" })).toContainText("On the chart");
  await expect(status.locator("li", { hasText: "Items still to review" })).toContainText("Not finished");
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t697-review.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const button of await status.getByRole("button").all()) {
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  // The sidebar slides away after the resize.
  await expect(page.locator(".sidebar")).not.toBeInViewport();
  await status.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t697-status-390.png` });
  await page.setViewportSize({ width: 1440, height: 1050 });

  await status.getByRole("button", { name: "Open the chart at Diagnoses" }).click();
  await expect(page.locator(".individual-chart")).toContainText("Sample condition");
  // Every section the review links to exists on the chart.
  for (const id of ["chart-diagnoses", "chart-appointments", "chart-cover-page", "chart-meds", "chart-shift-notes"]) {
    await expect(page.locator(`#${id}`).first()).toBeAttached();
  }
});

test("T700: a filed PCSP with blank pages says so instead of showing an empty sheet", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Documents", exact: true }).click();
  await page.getByRole("button", { name: "Add document", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Program site").selectOption({ label: "Cedar House" });
  await dialog.getByLabel("Individual", { exact: true }).selectOption({ label: "Ellis Hart" });
  await dialog.getByLabel("What is this document?").selectOption("pcsp");
  await dialog.getByLabel("Choose sample PDF").setInputFiles(pdfFile("blank.pdf", []));
  await dialog.getByLabel("Requirement", { exact: true }).fill("Review sample plan");
  await dialog.getByLabel("Document page count").fill("1");
  await dialog.getByLabel("Source page").fill("1");
  await dialog.getByRole("button", { name: "Save draft for review" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Documents", exact: true }).click();
  await page.getByRole("button", { name: "Open Ellis Hart · PCSP 2026 v4 draft", exact: true }).click();
  await page.getByRole("dialog", { name: "Document record & history" }).getByRole("button", { name: /^Preview / }).click();
  const preview = page.getByRole("dialog", { name: "Ellis Hart · PCSP 2026" });
  await expect(preview.getByRole("status")).toContainText("every page in it is blank");
  await expect(preview.locator(".pdf-pages")).toHaveCount(0);
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t700-blank.png` });
});
