import { jsPDF } from "jspdf";
import { test, expect, type Locator, type Page } from "./fixtures";

/**
 * F-541-1: on a phone the PCSP review, the signature sheet and the document
 * preview are reached from More, each has an address that opens it, and the
 * navigation never covers what they end with.
 * F-541-2: the sheet and Staff readiness say the same sentence.
 */
test.setTimeout(120_000);
const SHOTS = process.env.WALKTHROUGH_DIR;
const PHONE = { width: 390, height: 844 };

async function signIn(page: Page, agency = "EVERGREEN-MO", username = "sarah.mitchell") {
  await page.goto("/");
  await fillSignIn(page, agency, username);
  await expect(page.locator(".topbar, .msh-header").or(page.getByText("Select your home")).first()).toBeVisible({ timeout: 30_000 });
}
async function fillSignIn(page: Page, agency = "EVERGREEN-MO", username = "sarah.mitchell") {
  await page.getByLabel("Provider code").fill(agency);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}
const nav = (page: Page) => page.getByRole("navigation", { name: "Mobile" });
async function phoneHome(page: Page) {
  await page.setViewportSize(PHONE);
  await signIn(page);
  const home = page.getByRole("heading", { name: /Today at/ });
  await expect(home.or(page.getByText("Select your home")).first()).toBeVisible({ timeout: 30_000 });
  if (await page.getByText("Select your home").isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(home).toBeVisible();
}
async function fromMore(page: Page, name: RegExp) {
  await nav(page).getByRole("button", { name: "More", exact: true }).click();
  const row = page.getByRole("dialog", { name: "More" }).getByRole("button", { name });
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await row.click();
}
const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
async function tall(buttons: Locator) {
  for (const button of await buttons.all()) {
    // Polled: a dialog is scaled while it opens.
    if (await button.isVisible()) {
      await expect.poll(async () => (await button.boundingBox())!.height, { message: await button.innerText() }).toBeGreaterThanOrEqual(48);
    }
  }
}
/** The control is the topmost thing at its own centre once scrolled to. */
async function uncovered(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  expect(await control.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return !!top && (el.contains(top) || top.contains(el));
  }), await control.innerText()).toBe(true);
}

test("signature sheets: from More to a sheet, its document, Back, a reload and a bad link", async ({ page, context }) => {
  await phoneHome(page);
  await fromMore(page, /Signature sheets/);
  await expect(page).toHaveURL(/#\/acknowledgments$/);
  const list = page.locator(".ack-list");
  const open = list.locator("tbody tr", { hasText: "Ellis Hart" }).getByRole("button").first();
  await expect(open).toBeVisible();
  await tall(list.getByRole("button"));
  await uncovered(list.getByRole("button").last());
  await noSideways(page);
  await page.screenshot({ path: `${SHOTS}/f541-sheets-390.png` });

  await open.click();
  await expect(page).toHaveURL(/#\/acknowledgments\/[^/]+$/);
  const sheet = page.getByRole("dialog").first();
  await expect(sheet.locator(".ack-count-line")).toContainText("PCSP signatures:");
  await tall(sheet.getByRole("button"));
  await uncovered(sheet.getByRole("button").last());
  await noSideways(page);
  await page.screenshot({ path: `${SHOTS}/f541-sheet-390.png` });

  const address = page.url();
  await page.reload();
  await expect(page.locator(".ack-count-line")).toBeVisible({ timeout: 30_000 });
  await page.goBack();
  await expect(page).toHaveURL(/#\/acknowledgments$/);
  await expect(page.locator(".ack-count-line")).toHaveCount(0);
  await expect(list).toBeVisible();

  // The reported path: the link alone, in a new tab. It used to land on Home.
  const tab = await context.newPage();
  await tab.clock.setFixedTime(new Date("2026-09-12T12:00:00-05:00"));
  await tab.setViewportSize(PHONE);
  await tab.goto(address);
  await expect(tab.locator(".ack-count-line")).toBeVisible({ timeout: 30_000 });
  await tab.goto(address.replace(/[^/]+$/, "not-a-sheet"));
  await tab.reload();
  await expect(tab.getByText("That signature sheet did not open")).toBeVisible({ timeout: 30_000 });
  await expect(tab).toHaveURL(/#\/acknowledgments$/);
});

test("on a computer, a phone link followed over an open sheet closes the sheet", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.evaluate(() => { location.hash = "#/acknowledgments"; });
  await page.locator(".ack-list tbody tr", { hasText: "Ellis Hart" }).getByRole("button").first().click();
  await expect(page.locator(".ack-count-line")).toBeVisible();
  await page.evaluate(() => { location.hash = "#/health"; });
  await expect(page).toHaveURL(/#\/individuals$/);
  await expect(page.locator(".ack-count-line")).toHaveCount(0);
});

test("signed out, a sheet's link opens that sheet after signing in", async ({ page }) => {
  await phoneHome(page);
  await fromMore(page, /Signature sheets/);
  await page.locator(".ack-list tbody tr", { hasText: "Ellis Hart" }).getByRole("button").first().click();
  await expect(page).toHaveURL(/#\/acknowledgments\/[^/]+$/);
  const hash = new URL(page.url()).hash;
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Your profile" }).click();
  await page.getByRole("dialog", { name: "Your profile" }).getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Provider code")).toBeVisible();
  await page.setViewportSize(PHONE);
  await page.goto("about:blank");
  await page.goto("/" + hash);
  await fillSignIn(page);
  await expect(page.locator(".ack-count-line")).toBeVisible({ timeout: 30_000 });
});

test("PCSP reviews: from More to one review, a reload, Back, Mobile view and the file preview", async ({ page }) => {
  // The operator turns reading on for the demo agency, then a PCSP is uploaded on the phone.
  await page.addInitScript(() => Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true }));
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
  await phoneHome(page);

  await page.evaluate(() => { location.hash = "#/documents/upload"; });
  await page.locator(".doc-form label", { hasText: /^Individual/ }).locator("select").selectOption({ label: "Ellis Hart" });
  const pdf = new jsPDF();
  pdf.text(Array.from({ length: 24 }, (_, i) => `Person centered plan line ${i + 1}: supports, outcomes and daily routines.`), 20, 20);
  await page.getByLabel(/^File \(PDF or DOCX/).setInputFiles({ name: "plan.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf.output("arraybuffer")) });
  await page.getByRole("button", { name: /^Upload / }).click();
  const review = page.getByRole("heading", { name: "Step 1 · Review proposals" });
  await expect(review).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/#\/documents\/extractions\/[^/]+$/);

  // The door: Home, More, PCSP reviews, the list, the review.
  await nav(page).getByRole("button", { name: "Home", exact: true }).click();
  await fromMore(page, /PCSP reviews/);
  await expect(page).toHaveURL(/#\/documents\/extractions$/);
  const row = page.locator(".doc-queue-row", { hasText: "plan.pdf" }).getByRole("button");
  await tall(row);
  await uncovered(row);
  await noSideways(page);
  await page.screenshot({ path: `${SHOTS}/f541-reviews-390.png` });
  await row.click();
  await expect(review).toBeVisible();
  await noSideways(page);
  await tall(page.locator(".extraction-review").getByRole("button"));
  await uncovered(page.getByRole("button", { name: "Approve extraction" }));
  await uncovered(page.locator(".extraction-review").getByRole("button").last());
  await page.screenshot({ path: `${SHOTS}/f541-review-end-390.png` });
  await page.reload();
  await expect(review).toBeVisible({ timeout: 30_000 });

  // "Mobile view" keeps the review instead of dropping to Home.
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.locator(".sidebar").getByRole("button", { name: /Mobile view/ }).click();
  await page.setViewportSize(PHONE);
  await expect(review).toBeVisible();
  await expect(page).toHaveURL(/#\/documents\/extractions\/[^/]+$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/documents\/extractions$/);
  await expect(row).toBeVisible();
});

test("the PCSP behind a sheet previews full screen on the phone, clear of the navigation", async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("f541")) localStorage.setItem("complyrer.viewMode", "desktop");
    Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true });
  });
  await signIn(page);
  await page.getByRole("button", { name: "Documents", exact: true }).click();
  await page.getByRole("button", { name: "Add document", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Program site").selectOption({ label: "Cedar House" });
  await dialog.getByLabel("Individual", { exact: true }).selectOption({ label: "Ellis Hart" });
  const pdf = new jsPDF();
  pdf.text("Person centered plan", 20, 20);
  await dialog.getByLabel("What is this document?").selectOption("pcsp");
  await dialog.getByLabel("Choose sample PDF").setInputFiles({ name: "plan.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf.output("arraybuffer")) });
  await dialog.getByLabel("Requirement", { exact: true }).fill("Review sample plan");
  await dialog.getByLabel("Document page count").fill("1");
  await dialog.getByLabel("Source page").fill("1");
  await dialog.getByRole("button", { name: "Save draft for review" }).click();
  await expect(dialog).toHaveCount(0);
  // The demo's sheets were made without files. Give the sheet's version the one just stored, as hosted has.
  expect(await page.evaluate(() => {
    let linked = 0;
    for (const key of Object.keys(localStorage)) {
      const saved = localStorage.getItem(key)!;
      if (!saved.includes('"packets"')) continue;
      const meta = JSON.parse(saved);
      const stored = meta.db.versions.find((row: { storagePath?: string | null }) => row.storagePath);
      for (const sheet of meta.db.packets) {
        const version = meta.db.versions.find((row: { id: string }) => row.id === sheet.documentVersionId);
        if (stored && version && sheet.status === "open") { version.storagePath = stored.storagePath; linked += 1; }
      }
      localStorage.setItem(key, JSON.stringify(meta));
    }
    localStorage.removeItem("complyrer.viewMode");
    sessionStorage.setItem("f541", "phone");
    return linked;
  })).toBeGreaterThan(0);
  await page.setViewportSize(PHONE);
  await page.goto("/#/acknowledgments");
  await page.reload();
  await page.locator(".ack-list tbody tr", { hasText: "Ellis Hart" }).getByRole("button").first().click();
  const actions = page.locator(".ack-sheet .document-file-actions");
  await tall(actions.getByRole("button"));
  const preview = actions.getByRole("button", { name: /^Preview / });
  await uncovered(preview);
  await preview.click();
  const viewer = page.locator(".candidate-preview");
  await expect(viewer.locator(".pdf-page canvas").first()).toBeVisible({ timeout: 20_000 });
  await tall(viewer.getByRole("button"));
  await uncovered(viewer.getByRole("button").last());
  await noSideways(page);
  await page.screenshot({ path: `${SHOTS}/f541-preview-390.png` });
});

test("the sheet and Staff readiness say the same sentence, before and after the list is updated", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1050 });
  await signIn(page);
  // The demo's published ISP data predates staff confirmation; ask for it, as a published PCSP does.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      const saved = localStorage.getItem(key)!;
      if (!saved.includes('"ispPrograms"')) continue;
      const meta = JSON.parse(saved);
      for (const program of meta.db.ispPrograms) program.requiresAcknowledgement = true;
      localStorage.setItem(key, JSON.stringify(meta));
    }
    location.hash = "#/acknowledgments";
  });
  await page.reload();
  await page.locator(".ack-list tbody tr", { hasText: "Ellis Hart" }).getByRole("button").first().click();
  const line = page.locator(".ack-count-line");
  await expect(line).toBeVisible();
  const rows = page.locator(".ack-sheet tbody tr");
  const before = await rows.count();
  await expect(line).toContainText(`of ${before} staff asked to sign`);
  await page.getByRole("button", { name: /Update staff list/ }).click();
  // The sentence reads much the same before the update lands; the new row does not.
  await expect(rows).toHaveCount(before + 1);
  const signers = before + 1;
  await expect(line).toContainText(`of ${signers} staff asked to sign`);
  const sheetSays = await line.innerText();
  expect(sheetSays).toContain("also asked to confirm the ISP data");
  await page.screenshot({ path: `${SHOTS}/f541-sheet-1440.png` });
  await page.keyboard.press("Escape");
  await page.locator(".sidebar").getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  const readiness = page.locator("#chart-shift-notes").getByRole("region", { name: "Staff readiness" });
  await expect(readiness).toContainText(sheetSays, { timeout: 20_000 });
  // T742: every other place that states this plan's count says the same.
  const count = `1 of ${signers} staff asked to sign has signed`;
  expect(sheetSays).toContain(count);
  await expect(readiness).toContainText(/ISP data: \d+ of \d+ staff ha(s|ve) confirmed it/);
  await expect(page.locator("#chart-pcsp")).toContainText(count);
  await expect(page.locator("#chart-staff")).toContainText(count);
  await expect(page.locator(".obligation-card:not(.training-card)", { hasText: "PCSP for Ellis Hart" })).toContainText(count);
  await readiness.screenshot({ path: `${SHOTS}/f541-readiness-1440.png` });
  await page.evaluate(() => void (location.hash = "#/acknowledgments"));
  await expect(page.locator(".ack-list tbody tr", { hasText: "Ellis Hart" })).toContainText(count);
});
