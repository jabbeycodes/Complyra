import type { Locator } from "@playwright/test";
import { test, expect, type Page } from "./fixtures";

/**
 * T779: HR asks a staff member for an identity document in the app. The
 * person's notice opens their own binder, their upload closes the request,
 * and HR sees that. The demo has no server to write the notice, so the test
 * saves the same row the database function writes
 * (supabase/tests/binder_identity_requests.sql proves that half).
 */
test.setTimeout(120_000);
const PHONE = { width: 390, height: 844 };
const shots = process.env.WALKTHROUGH_DIR ?? "playwright-report/screenshots";

async function signIn(page: Page, username: string) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeHidden({ timeout: 30_000 });
}
async function switchTo(page: Page, username: string) {
  await page.getByRole("button", { name: /Your profile|profile/i }).first().click();
  await page.getByRole("dialog", { name: "Your profile" }).getByRole("button", { name: "Sign out" }).click();
  await signIn(page, username);
}
async function go(page: Page, hash: string) {
  await page.evaluate((next) => { window.location.hash = next; }, hash);
}
async function useView(page: Page, view: "desktop" | "mobile") {
  await page.evaluate((mode) => localStorage.setItem("complyrer.viewMode", mode), view);
  await page.setViewportSize(view === "mobile" ? PHONE : { width: 1280, height: 900 });
  await page.reload();
}

/** T828: the tap opens a confirm; nothing is asked until "Send request". */
async function sendRequest(page: Page, name: string) {
  const confirm = page.getByRole("alertdialog", { name: `Ask ${name} for their` });
  await expect(confirm).toContainText("New Hire Binder by");
  await confirm.getByRole("button", { name: "Send request" }).click();
  await expect(confirm).toBeHidden();
}

/** Text contrast on the fill the person sees, see-through fills included. */
async function contrast(chip: Locator) {
  return chip.evaluate((node) => {
    const parts = (css: string) => css.match(/[\d.]+/g)!.map(Number);
    // Paint each see-through fill over the one behind it, back to front.
    const fills: number[][] = [];
    for (let at: Element | null = node; at; at = at.parentElement) {
      const [r, g, b, a = 1] = parts(getComputedStyle(at).backgroundColor);
      fills.unshift([r, g, b, a]);
      if (a === 1) break;
    }
    const seen = fills.reduce((under, [r, g, b, a]) => [r, g, b].map((c, i) => c * a + under[i] * (1 - a)), [255, 255, 255]);
    const light = (rgb: number[]) => {
      const [r, g, b] = rgb.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [hi, lo] = [light(parts(getComputedStyle(node).color).slice(0, 3)), light(seen)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  });
}

test("HR asks, the notice opens the person's binder on a phone, and the upload closes it", async ({ page }) => {
  await signIn(page, "tanya.brooks");
  await useView(page, "desktop");
  await go(page, "#/hub/binder");
  const binder = page.getByRole("region", { name: "New hire binder" });
  await binder.getByLabel("Staff member").selectOption({ label: "Casey Adams" });
  const i9 = binder.locator(".hub-list-item", { hasText: "Form I-9 and its identity documents" });
  const ask = i9.getByRole("button", { name: "Ask in the app for the Form I-9 documents" });
  await expect(ask).toBeVisible({ timeout: 30_000 });
  expect((await ask.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await ask.click();
  await sendRequest(page, "Casey Adams");
  await expect(i9).toContainText("waiting for Casey Adams");
  await i9.getByRole("button", { name: /^Cancel request/ }).click();
  await expect(ask).toBeVisible();
  await ask.click();
  await sendRequest(page, "Casey Adams");
  await expect(i9).toContainText("waiting for Casey Adams");
  expect(await contrast(i9.locator(".candidate-request-state"))).toBeGreaterThanOrEqual(4.5);
  await i9.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/t779-hr-asked.png` });

  // The row request_binder_document writes for the person asked.
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("complyra-v2-meta")!);
    const db = saved.db;
    const person = db.profiles.find((row: { fullName: string }) => row.fullName === "Casey Adams");
    db.notifications = [...(db.notifications ?? []), {
      id: "t779-notice", agencyId: db.memberships.find((row: { userId: string }) => row.userId === person.id).agencyId,
      userId: person.id, roleKey: null, type: "document.requested", title: "HR needs your Form I-9 documents",
      body: "Upload a copy in your New Hire Binder by September 19, 2026.", deepLink: "/hub/binder",
      entityType: "binder_request", entityId: "r", dedupeKey: "document.requested:r",
      createdAt: new Date().toISOString(), readAt: null,
    }];
    localStorage.setItem("complyra-v2-meta", JSON.stringify(saved));
  });
  await page.reload();
  await switchTo(page, "casey.adams");

  // Desktop: the notice opens the binder tab.
  await page.getByRole("button", { name: /notification/i }).first().click();
  await page.getByRole("button", { name: /HR needs your Form I-9 documents/ }).click();
  await expect(page).toHaveURL(/#\/hub\/binder$/);
  await expect(i9).toContainText("HR asked for this. Upload a copy by");
  await expect(i9.getByRole("button", { name: /Ask in the app|Cancel request/ })).toHaveCount(0);

  // Phone, from Home: the same notice, the same row, and the upload.
  await go(page, "#/");
  await useView(page, "mobile");
  await page.getByRole("button", { name: /notification/i }).first().click();
  await page.getByRole("button", { name: /HR needs your Form I-9 documents/ }).click();
  const row = page.locator(".msh-row", { hasText: "Form I-9 and its identity documents" });
  await expect(row).toContainText("HR asked for this. Upload a copy by", { timeout: 30_000 });
  const license = page.locator(".msh-row", { hasText: "Driver's license copy" });
  await expect(license.getByText(/Upload a copy|Replace document/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(await contrast(row.locator(".candidate-request-state"))).toBeGreaterThanOrEqual(4.5);
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/t779-phone-asked.png` });
  await row.locator('input[type="file"]').setInputFiles({ name: "i9.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await expect(row).toContainText("i9.pdf");
  await expect(row).not.toContainText("HR asked for this");

  await useView(page, "desktop");
  await switchTo(page, "tanya.brooks");
  await go(page, "#/hub/binder");
  await binder.getByLabel("Staff member").selectOption({ label: "Casey Adams" });
  await expect(i9).toContainText("i9.pdf", { timeout: 30_000 });
  await expect(i9.getByRole("button", { name: /Ask in the app|Cancel request/ })).toHaveCount(0);
});

/**
 * The retest of T779 signed in as the administrator, who does not hold
 * certificates.manage by default, and found no way to ask.
 */
test("an administrator asks for both identity documents and cancels", async ({ page }) => {
  await signIn(page, "sarah.mitchell");
  await useView(page, "desktop");
  await go(page, "#/hub/binder");
  const binder = page.getByRole("region", { name: "New hire binder" });
  await binder.getByLabel("Staff member").selectOption({ label: "Casey Adams" });
  const i9 = binder.locator(".hub-list-item", { hasText: "Form I-9 and its identity documents" });
  const ask = i9.getByRole("button", { name: "Ask in the app for the Form I-9 documents" });
  await expect(ask).toBeVisible({ timeout: 30_000 });
  expect((await ask.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await i9.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/t779-admin-can-ask.png` });
  await ask.click();
  await sendRequest(page, "Casey Adams");
  await expect(i9).toContainText("waiting for Casey Adams");
  await i9.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/t779-admin-asked.png` });

  // The same rows at phone width.
  await page.setViewportSize(PHONE);
  await i9.scrollIntoViewIfNeeded();
  const cancel = i9.getByRole("button", { name: /^Cancel request/ });
  await expect(cancel).toBeVisible();
  expect((await cancel.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await cancel.click({ trial: true }); // The menu has slid away after the resize.
  await page.screenshot({ path: `${shots}/t779-admin-phone-asked.png` });
  await cancel.click();
  await expect(ask).toBeVisible();
  await i9.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/t779-admin-phone-can-ask.png` });

  // The driver's license row offers it whenever no current copy is on file.
  await page.setViewportSize({ width: 1280, height: 900 });
  const license = binder.locator(".hub-list-item", { hasText: "Driver's license copy" });
  const staff = await binder.getByLabel("Staff member").locator("option").allTextContents();
  let found = false;
  for (const name of staff.filter((label) => !label.includes("(you)"))) {
    await binder.getByLabel("Staff member").selectOption({ label: name });
    await expect(binder.getByText(`${name}'s new hire file.`)).toBeVisible();
    await expect(license).toBeVisible({ timeout: 30_000 });
    const button = license.getByRole("button", { name: "Ask in the app for the driver’s license" });
    if (await button.waitFor({ timeout: 1500 }).then(() => true, () => false)) {
      found = true;
      await button.click();
      await sendRequest(page, name);
      await expect(license).toContainText(`waiting for ${name}`);
      await license.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${shots}/t779-admin-license-asked.png` });
      break;
    }
  }
  expect(found).toBe(true);
});

/** T828: an accidental tap sends nothing, on a desktop or a phone. */
test("asking is confirmed first, and Cancel leaves no request", async ({ page }) => {
  await signIn(page, "tanya.brooks");
  await useView(page, "desktop");
  await go(page, "#/hub/binder");
  const binder = page.getByRole("region", { name: "New hire binder" });
  await binder.getByLabel("Staff member").selectOption({ label: "Casey Adams" });
  const i9 = binder.locator(".hub-list-item", { hasText: "Form I-9 and its identity documents" });
  const ask = i9.getByRole("button", { name: "Ask in the app for the Form I-9 documents" });
  await expect(ask).toBeVisible({ timeout: 30_000 });
  const confirm = page.getByRole("alertdialog", { name: "Ask Casey Adams for their Form I-9 documents?" });
  const cancel = confirm.getByRole("button", { name: "Cancel" });
  for (const [size, width, height] of [["desktop", 1280, 900], ["phone", 390, 844], ["small-phone", 320, 640]] as const) {
    await page.setViewportSize({ width, height });
    await ask.click();
    await expect(confirm).toContainText("Open until");
    await expect(confirm).toContainText("HR needs your Form I-9 documents. Upload a copy in your New Hire Binder by");
    await expect(cancel).toBeFocused();
    for (const button of [cancel, confirm.getByRole("button", { name: "Send request" })]) {
      await expect(button).toBeInViewport({ ratio: 1 });
      // Polled: the dialog opens with a short scale-in.
      await expect.poll(async () => (await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${shots}/t828-confirm-${size}.png` });
    await cancel.click();
    await expect(confirm).toBeHidden();
    await expect(ask).toBeVisible();
    await expect(i9).not.toContainText("waiting for");
  }
  // A double click asks one question, not two.
  await page.setViewportSize({ width: 1280, height: 900 });
  await ask.dblclick();
  await expect(confirm).toBeVisible();
  await cancel.click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.waitForTimeout(500); // A queued second question would open now.
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(saved).not.toContain("requestedByName");
});
