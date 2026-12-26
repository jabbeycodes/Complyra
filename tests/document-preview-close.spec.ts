import { readFileSync } from "node:fs";
import { jsPDF } from "jspdf";
import { appCsp } from "../cloudflare/securityHeaders.js";
import { test, expect, type Page } from "./fixtures";

/**
 * T788: the browser's own PDF viewer sat inside the preview dialog. Its Print
 * button put a print dialog over the app's tab, so the X and Escape did
 * nothing until a reload. The pages are drawn by the app now, and Print goes
 * through the shared print tab.
 */
// Each test signs in and files a document first.
test.describe.configure({ timeout: 60_000 });

async function preview(page: Page, view: "desktop" | "mobile", file: Buffer) {
  // The live site's security policy, so a page or decoder it would block fails here too.
  const csp = appCsp("").replace("; upgrade-insecure-requests", "");
  await page.route(/127\.0\.0\.1:5174\/(assets\/pdf\.worker|pdfjs\/|$)/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": csp } });
  });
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
  await page.evaluate(() => void (location.hash = "#/documents"));
  await page.getByRole("button", { name: "Add document", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Add a document" });
  await form.getByLabel("Program site").selectOption({ label: "Cedar House" });
  await form.getByLabel("Individual", { exact: true }).selectOption({ label: "Ellis Hart" });
  await form.getByLabel("Choose sample PDF").setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: file });
  await form.getByLabel("Requirement", { exact: true }).fill("Read this document");
  await form.getByLabel("What is this document?").selectOption("other");
  await form.getByLabel("Document name").fill("Photo consent");
  await form.getByRole("button", { name: "Save draft for review" }).click();
  await expect(form).toHaveCount(0);
  await page.evaluate(() => void (location.hash = "#/documents"));
  await page.getByRole("button", { name: "Open Photo consent v1 draft" }).click();
  const opener = page.getByRole("dialog", { name: "Document record & history" }).getByRole("button", { name: /^Preview / });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Photo consent" });
  await expect(dialog.getByRole("button", { name: "Open full screen" })).toBeVisible({ timeout: 20_000 });
  return { opener, dialog, document: dialog.getByRole("region", { name: "Pages of Photo consent" }) };
}

function textPdf(pages = 1) {
  const pdf = new jsPDF();
  for (let page = 1; page <= pages; page += 1) {
    if (page > 1) pdf.addPage();
    pdf.setFontSize(40).text(`Sheet ${page}`, 20, 40);
  }
  return Buffer.from(pdf.output("arraybuffer"));
}

/** How many dark dots are on a drawn page: a page that failed to draw has none. */
const ink = (page: Page, index = 0) => page.locator(".pdf-page canvas").nth(index).evaluate((el) => {
  const canvas = el as HTMLCanvasElement;
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  let dark = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0 && data[i] < 120) dark += 1;
  return dark;
});

for (const [name, view, viewport] of [
  ["desktop", "desktop", { width: 1440, height: 1050 }],
  ["phone", "mobile", { width: 390, height: 844 }],
] as const) {
  test(`X and Escape always close a document preview, before and after Print (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const { opener, dialog, document } = await preview(page, view, textPdf());
    await expect(document).toBeVisible();
    // Nothing of the browser's own viewer: its Print button is what froze the app.
    await expect(page.locator("iframe, embed, object")).toHaveCount(0);
    await expect.poll(() => ink(page)).toBeGreaterThan(200);
    await expect(document).toContainText("Sheet 1");

    // Escape, with focus inside the document.
    await document.click();
    await expect(document).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();

    // Escape, with focus outside it; and Print says plainly that it was refused.
    await page.evaluate(() => {
      const keep = window as unknown as { realOpen: typeof window.open };
      keep.realOpen = window.open;
      window.open = () => null;
    });
    await opener.click();
    const print = dialog.getByRole("button", { name: /^Print / });
    await print.click();
    await expect(dialog.getByRole("alert")).toContainText("Nothing was printed. Your browser blocked the print page.");
    await expect(page.locator("iframe")).toHaveCount(0);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t788-blocked-${name}.png` });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();

    // The X, after a print that opened its own page.
    await page.evaluate(() => { window.open = (window as unknown as { realOpen: typeof window.open }).realOpen; });
    await opener.click();
    const popup = page.waitForEvent("popup");
    await print.click();
    await popup;
    await expect(dialog.getByRole("status")).toContainText("Opened for printing.");
    await page.bringToFront();
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t788-preview-${name}.png` });
    await dialog.getByRole("button", { name: "Close dialog" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test(`every page of a long document can be reached and made larger (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const { dialog, document } = await preview(page, view, textPdf(6));
    await expect(dialog.getByText("6 pages")).toBeVisible();
    // The label comes with the file; the sheets follow once the room for them
    // is measured. Scrolled before that, there is nothing to scroll and the
    // last page is never reached.
    await expect(document.locator(".pdf-page")).toHaveCount(6);
    await document.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(page.locator(".pdf-page").last()).toContainText("Sheet 6");
    await expect(page.locator(".pdf-page").last().locator("canvas")).toBeInViewport();

    const sheet = page.locator(".pdf-page").last();
    const before = (await sheet.boundingBox())!.width;
    const larger = dialog.getByRole("button", { name: "Larger" });
    await larger.click();
    await expect.poll(async () => (await sheet.boundingBox())!.width).toBeGreaterThan(before * 1.2);
    await expect(dialog.getByText("125%")).toBeVisible();
    for (const button of await dialog.getByRole("button").all()) {
      const box = (await button.boundingBox())!;
      expect(Math.min(box.width, box.height), await button.innerText()).toBeGreaterThanOrEqual(48);
    }
    // Zooming scrolls inside the document, never the screen behind it.
    expect(await page.evaluate(() => window.document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await dialog.getByRole("button", { name: "Smaller" }).click();
    await expect(dialog.getByText("100%")).toBeVisible();
  });
}

test("a scanned page (JPEG 2000) is drawn under the live security policy", async ({ page }) => {
  await preview(page, "desktop", readFileSync(new URL("./fixtures-files/scan-jpx.pdf", import.meta.url)));
  await expect.poll(() => ink(page), { timeout: 15_000 }).toBeGreaterThan(200);
});

test("a file that is not a readable PDF says so, and still closes", async ({ page }) => {
  const { dialog } = await preview(page, "desktop", Buffer.from("%PDF-1.7\nnot really a PDF"));
  await expect(dialog.getByRole("alert")).toContainText("could not be shown here");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});
