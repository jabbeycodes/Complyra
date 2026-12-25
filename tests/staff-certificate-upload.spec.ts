import { test, expect, type Page } from "./fixtures";
import { linesPdf } from "../src/testSupport/pdfFixtures";

/**
 * Joshua, 2026-12-24: staff upload their own certificates in the Employee
 * Hub, HR approves, and the record and compliance status follow. The demo
 * DSP's yearly abuse and neglect training is due soon, so a course
 * certificate for it is the one that must turn that row complete.
 * The fixtures pin the clock to 2026-09-12.
 */
test.setTimeout(180_000);
const PHONE = { width: 390, height: 844 };
const shots = process.env.WALKTHROUGH_DIR ?? "playwright-report/screenshots";
const STAFF = "casey.adams";
const COURSE = "Abuse and Neglect: Reporting and Prevention";
const TYPE = "Abuse, neglect & exploitation training";

async function signIn(page: Page, username: string) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeHidden({ timeout: 30_000 });
}
/** Ends the session but keeps the demo's saved records, like a shared computer. */
async function switchTo(page: Page, username: string) {
  await page.getByRole("button", { name: /Your profile|profile/i }).first().click();
  await page.getByRole("dialog", { name: "Your profile" }).getByRole("button", { name: "Sign out" }).click();
  await signIn(page, username);
}
async function go(page: Page, hash: string) {
  await page.evaluate((next) => { window.location.hash = next; }, hash);
}
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test("desktop: a DSP uploads, HR approves, and the DSP's compliance turns complete", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await signIn(page, STAFF);
  await go(page, "#/hub/compliance");
  const row = page.getByRole("listitem").filter({ hasText: TYPE });
  await expect(row).toContainText("due soon", { timeout: 30_000 });
  await row.getByRole("button", { name: /Upload certificate for/ }).click();
  const form = page.getByRole("dialog", { name: "Upload certificate" });
  await form.getByLabel("Certificate file").setInputFiles({
    name: "course.pdf", mimeType: "application/pdf",
    buffer: Buffer.from(linesPdf([
      "Certificate of Completion", "This is to certify that", "Casey Adams", "has successfully completed the course",
      COURSE, "on 09/01/2026", "for a total of 1.00 training hours",
    ])),
  });
  await expect(form.getByLabel("Date completed")).toHaveValue("2026-09-01", { timeout: 20_000 });
  await expect(form.getByLabel("Name on the certificate")).toHaveValue(COURSE);
  await expect(form.getByLabel("Expiry date")).toHaveValue("2027-09-01");
  await expect(form).not.toContainText(/training hours/i);
  await page.screenshot({ path: `${shots}/cert-upload-desktop.png` });
  await form.getByRole("button", { name: "Send to HR" }).click();
  await expect(form).toBeHidden();
  await expect(row).toContainText("waiting for HR");
  await expect(row).toContainText("due soon");
  await page.screenshot({ path: `${shots}/cert-mine-desktop.png` });

  await switchTo(page, "tanya.brooks");
  await go(page, "#/certificates");
  const queue = page.getByRole("region", { name: "Certificates to review" });
  await queue.getByRole("button", { name: /^Review Abuse/ }).click({ timeout: 30_000 });
  const review = page.getByRole("dialog", { name: /Review certificate: Casey Adams/ });
  await expect(review.getByText("Read from file: Sep 1, 2026")).toBeVisible({ timeout: 20_000 });
  await expect(review.getByLabel("Counts toward").locator("option:checked")).toHaveText(TYPE);
  await page.screenshot({ path: `${shots}/cert-review-desktop.png` });
  await review.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(review).toBeHidden();
  await expect(queue).toContainText("Nothing is waiting for review");
  await page.screenshot({ path: `${shots}/cert-queue-desktop.png` });

  await switchTo(page, STAFF);
  await go(page, "#/hub/compliance");
  await expect(row).toContainText("complete", { timeout: 30_000 });
  await expect(row).toContainText("Sep 1, 2027");
  await expect(row.getByRole("button", { name: /Upload certificate/ })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Certificates you sent" })).toContainText("Approved");
});

test("phone: a DSP sends a photo, HR sends it back with a reason, and nothing on the record moves", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await signIn(page, STAFF);
  await page.getByRole("button", { name: /^My compliance: / }).click({ timeout: 30_000 });
  const open = page.getByRole("button", { name: "Upload certificate", exact: true });
  await expect(open).toBeVisible({ timeout: 30_000 });
  await noSideScroll(page);
  await page.screenshot({ path: `${shots}/cert-mine-phone.png`, fullPage: true });
  const rowUpload = page.getByRole("button", { name: `Upload certificate for ${TYPE}` });
  await rowUpload.scrollIntoViewIfNeeded();
  expect((await rowUpload.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await page.screenshot({ path: `${shots}/cert-row-phone.png` });
  await open.click();
  const form = page.getByRole("dialog", { name: "Upload certificate" });
  await form.getByLabel("Certificate file").setInputFiles({
    name: "card.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"),
  });
  await expect(form).toContainText("could not read this file");
  await form.getByLabel("What is it for?").selectOption({ label: TYPE });
  await form.getByLabel("Name on the certificate").fill("Course card");
  await form.getByLabel("Date completed").fill("2026-09-01");
  // The dialog scales up as it opens; measure it once it has settled.
  await form.evaluate((el) => Promise.all(el.getAnimations().map((run) => run.finished)));
  for (const control of await form.locator("input, select, button[type=submit]").all()) {
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  }
  await noSideScroll(page);
  await page.screenshot({ path: `${shots}/cert-upload-phone.png` });
  await form.getByRole("button", { name: "Send to HR" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole("region", { name: "Certificates you sent" })).toContainText("Waiting for HR");

  await page.evaluate(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  await switchTo(page, "tanya.brooks");
  await go(page, "#/certificates");
  await page.setViewportSize(PHONE);
  await page.getByRole("button", { name: /^Review Course card/ }).click({ timeout: 30_000 });
  const review = page.getByRole("dialog", { name: /Review certificate/ });
  await expect(review.getByText(/no text to read/)).toBeVisible({ timeout: 20_000 });
  await noSideScroll(page);
  await page.screenshot({ path: `${shots}/cert-review-phone.png` });
  await review.getByRole("button", { name: "Do not approve" }).click();
  await review.getByLabel("Why is it not approved?").fill("The photo is too small to read.");
  await review.getByRole("button", { name: "Send back to staff" }).click();
  await expect(review).toBeHidden();

  await page.setViewportSize({ width: 1280, height: 900 });
  await switchTo(page, STAFF);
  await go(page, "#/hub/compliance");
  await expect(page.getByRole("region", { name: "Certificates you sent" })).toContainText("HR said: The photo is too small to read.", { timeout: 30_000 });
  await expect(page.getByRole("listitem").filter({ hasText: TYPE }).first()).toContainText("due soon");
});
