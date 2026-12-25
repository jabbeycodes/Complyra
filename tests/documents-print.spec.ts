import { jsPDF } from "jspdf";
import { appCsp } from "../cloudflare/securityHeaders.js";
import { test, expect, type Page } from "./fixtures";

/**
 * T675 / T677: a filed document can be previewed, printed and downloaded,
 * and the New Hire Binder and Binder Board can be printed and downloaded.
 */
async function signIn(page: Page) {
  // The live site's security policy, so a preview it would block fails here too.
  await page.route("**/", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "content-security-policy": appCsp("").replace("; upgrade-insecure-requests", "") },
    });
  });
  await page.addInitScript(() => {
    localStorage.setItem("complyrer.viewMode", "desktop");
    Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true });
  });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".topbar")).toBeVisible();
}

async function fileDocument(page: Page) {
  await page.getByRole("button", { name: "Documents", exact: true }).click();
  await page.getByRole("button", { name: "Add document", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Program site").selectOption({ label: "Cedar House" });
  await dialog.getByLabel("Individual", { exact: true }).selectOption({ label: "Ellis Hart" });
  const pdf = new jsPDF();
  pdf.text("Sample plan", 20, 20);
  await dialog.getByLabel("What is this document?").selectOption("pcsp");
  await dialog.getByLabel("Choose sample PDF").setInputFiles({
    name: "sample-plan.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf.output("arraybuffer")),
  });
  await dialog.getByLabel("Requirement", { exact: true }).fill("Review sample plan");
  await dialog.getByLabel("Document page count").fill("1");
  await dialog.getByLabel("Source page").fill("1");
  await dialog.getByRole("button", { name: "Save draft for review" }).click();
  await expect(dialog).toHaveCount(0);
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("T675: a stored document previews, prints and downloads; a details-only record says so", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) errors.push(message.text());
  });
  await signIn(page);
  await fileDocument(page);
  await page.getByRole("button", { name: "Documents", exact: true }).click();

  await page.getByRole("button", { name: "Open Ellis Hart · PCSP 2026 v4 draft", exact: true }).click();
  const record = page.getByRole("dialog", { name: "Document record & history" });
  const download = page.waitForEvent("download");
  await record.getByRole("button", { name: /^Download / }).click();
  expect((await download).suggestedFilename()).toBe("Ellis Hart · PCSP 2026 v4 draft.pdf");
  await expect(record.getByRole("status")).toHaveText("Downloaded.");

  const tab = page.waitForEvent("popup");
  await record.getByRole("button", { name: /^Print / }).click();
  await expect(record.getByRole("status")).toContainText("Opened for printing.");
  await (await tab).close();
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t675-document-detail.png` });

  await record.getByRole("button", { name: /^Preview / }).click();
  const preview = page.getByRole("dialog", { name: "Ellis Hart · PCSP 2026" });
  await expect(preview.locator("iframe")).toHaveAttribute("src", /^blob:/);
  await expect(preview.getByRole("button", { name: "Open full screen" })).toBeVisible();
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t675-preview.png` });
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(record).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Open Ellis Hart · PCSP 2026 v2", exact: true }).click();
  await expect(record).toContainText("No file is stored with this version");
  await expect(record.getByRole("button", { name: /^(Preview|Print|Download) / })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // The same actions sit on the chart's Documents rows, on a narrow screen too.
  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  await page.setViewportSize({ width: 390, height: 844 });
  const row = page.getByRole("region", { name: "Documents" }).locator("li", { hasText: "v4 draft" });
  for (const name of [/^Preview /, /^Print /, /^Download /]) {
    const box = await row.getByRole("button", { name }).boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(48);
  }
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await row.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t675-chart-row-390.png` });
  expect(errors).toEqual([]);
});

test("T677: the binder and the board print and download", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Employee Hub", exact: true }).first().click();
  for (const [tabName, region, file] of [
    ["New Hire Binder", "New hire binder", /^new-hire-binder-sarah-mitchell-.*\.pdf$/],
    ["Binder Board", "Binder board", /^binder-board-.*\.pdf$/],
  ] as const) {
    await page.getByRole("tab", { name: tabName }).click();
    const panel = page.getByRole("region", { name: region });
    const download = page.waitForEvent("download");
    await panel.getByRole("button", { name: /^Download / }).click();
    expect((await download).suggestedFilename()).toMatch(file);
    const tab = page.waitForEvent("popup");
    await panel.getByRole("button", { name: /^Print / }).click();
    await expect(panel.getByRole("status")).toContainText("Opened for printing.");
    await (await tab).close();
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t677-${file.source.slice(1, 7)}.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    expect((await panel.getByRole("button", { name: /^Print / }).boundingBox())!.height).toBeGreaterThanOrEqual(48);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1440, height: 1050 });
  }
});
