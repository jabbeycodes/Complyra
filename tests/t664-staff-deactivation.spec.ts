import { expect, test, type Page } from "@playwright/test";

// T664: deactivate a leaver, prove they cannot sign in, reactivate them.
test.setTimeout(90_000);

const WORKER = "Alex Morgan";

async function fillSignIn(page: Page, username: string) {
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function openStaff(page: Page) {
  await page.goto("/");
  await fillSignIn(page, "sarah.mitchell");
  await page.getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ state: "visible", timeout: 3_000 }).catch(() => undefined);
  await page.keyboard.press("Escape");
  await page.evaluate(() => { location.hash = "#/staff"; });
  await expect(page.getByLabel("Search staff")).toBeVisible({ timeout: 15_000 });
}

test("a leaver's account is deactivated, refused at sign-in, and reactivated", async ({ page }, info) => {
  await openStaff(page);
  await page.getByLabel("Search staff").fill(WORKER);
  await page.getByRole("button", { name: `Manage access for ${WORKER}` }).click();
  const panel = page.getByRole("dialog", { name: `Access for ${WORKER}` });
  await panel.getByRole("button", { name: "Deactivate account" }).click();
  await panel.getByRole("textbox", { name: "Reason" }).fill("Last day was Friday");
  await panel.getByRole("button", { name: "Continue" }).click();
  const confirm = page.getByRole("alertdialog", { name: `Deactivate ${WORKER}'s account?` });
  await expect(confirm).toContainText("signed out everywhere now");
  await expect(confirm).toContainText("stay on file");
  await page.waitForTimeout(500); // the dialog's fade-in, for the picture only
  await page.screenshot({ path: info.outputPath("confirm.png") });

  // Cancelling changes nothing.
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(panel.getByText("can sign in.")).toBeVisible();
  // While a dialog fades out it ignores a tap over its backdrop, so a
  // Continue pressed too early opens nothing; wait until it has closed.
  await expect(confirm).toHaveCount(0);
  await panel.getByRole("button", { name: "Continue" }).click();
  await confirm.getByRole("button", { name: "Deactivate account" }).click();
  await expect(panel.getByText("Sign-in is off")).toBeVisible();
  await expect(panel.getByText("Last day was Friday")).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Role and home" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("deactivated-panel.png") });
  await page.getByRole("button", { name: "Close dialog" }).click();

  // Off the current list; found under Deactivated with a worded status.
  await expect(page.getByRole("button", { name: `Manage access for ${WORKER}` })).toHaveCount(0);
  await page.getByLabel("Account status").selectOption("deactivated");
  const row = page.locator("table tbody tr", { hasText: WORKER });
  await expect(row).toContainText("Deactivated");
  await page.screenshot({ path: info.outputPath("deactivated-list.png") });

  // Their own sign-in is refused.
  await page.evaluate(() => sessionStorage.clear());
  const signOut = page.getByRole("button", { name: /sign out/i }).first();
  const menu = page.getByRole("button", { name: "Open navigation" });
  if (await menu.isVisible()) await menu.click();
  await signOut.click();
  await expect(page.getByLabel("Provider code")).toBeVisible();
  await fillSignIn(page, "alex.morgan");
  await expect(page.getByText(/not recognized/)).toBeVisible();

  // Reactivate: they are back on the list.
  await openStaff(page);
  await page.getByLabel("Account status").selectOption("deactivated");
  await page.getByRole("button", { name: `Manage access for ${WORKER}` }).click();
  await panel.getByRole("button", { name: "Reactivate account" }).click();
  await panel.getByRole("textbox", { name: "Reason" }).fill("Rehired");
  await panel.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Reactivate account" }).click();
  await expect(panel.getByRole("heading", { name: "Role and home" })).toBeVisible();
  await expect(panel.getByText("Reactivated by")).toBeVisible();
});

test("an administrator cannot deactivate their own account", async ({ page }) => {
  await openStaff(page);
  await page.getByLabel("Search staff").fill("Sarah Mitchell");
  await page.getByRole("button", { name: "Manage access for Sarah Mitchell" }).click();
  const panel = page.getByRole("dialog", { name: "Access for Sarah Mitchell" });
  await expect(panel.getByText("You cannot deactivate your own account")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Deactivate account" })).toHaveCount(0);
});

test.describe("on a phone-width screen", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  // The phone shell has no staff table; managers reach it by Desktop view.
  test.beforeEach(({ page }) =>
    page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop")));
  test("the status filter and the control fit and are easy to tap", async ({ page }, info) => {
    await openStaff(page);
    const filter = page.getByLabel("Account status");
    expect((await filter.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    // The name, then the username with the status beside it.
    const cell = page.locator(".person-cell").first();
    const name = (await cell.locator("strong").boundingBox())!;
    const username = (await cell.locator(".cell-sub").boundingBox())!;
    expect(username.y).toBeGreaterThanOrEqual(name.y + name.height - 1);
    await page.screenshot({ path: info.outputPath("phone-list.png") });
    await page.getByLabel("Search staff").fill(WORKER);
    await page.getByRole("button", { name: `Manage access for ${WORKER}` }).click();
    const panel = page.getByRole("dialog", { name: `Access for ${WORKER}` });
    // The dialog opens by scaling up from 97%, so a 48px button measures 46.6px
    // until it settles; sizes are only true once the scaling has finished.
    await expect(panel).toHaveCSS("transform", "none");
    const button = panel.getByRole("button", { name: "Deactivate account" });
    await button.scrollIntoViewIfNeeded();
    const box = (await button.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(48);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await page.screenshot({ path: info.outputPath("phone-panel.png") });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test("the confirmation says a person at work now cannot clock out, and fits", async ({ page }, info) => {
    await openStaff(page);
    // The demo worker clocked in an hour ago and is on a shift until later today.
    await page.evaluate(() => {
      const agency = "00000000-0000-4000-8000-000000000001";
      const admin = "00000000-0000-4000-8000-000000000201";
      const staffId = "00000000-0000-4000-8000-000000000203";
      const siteId = "00000000-0000-4000-8000-000000000011";
      const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
      const root = JSON.parse(localStorage.getItem("complyrer.hr.v1") ?? "{}");
      const bucket = ((root[agency] ??= {})[admin] ??= {});
      (bucket.shifts ??= []).push({ id: "t664-now", agencyId: agency, siteId, staffId, title: "Now",
        startsAt: at(-1), endsAt: at(5), status: "published", createdBy: admin });
      (bucket.punches ??= []).push({ id: "t664-in", agencyId: agency, siteId, staffId, kind: "in",
        punchedAt: at(-1), source: "manager", note: null, shiftId: null, verificationMethod: "web" });
      localStorage.setItem("complyrer.hr.v1", JSON.stringify(root));
    });
    await page.getByLabel("Search staff").fill(WORKER);
    await page.getByRole("button", { name: `Manage access for ${WORKER}` }).click();
    const panel = page.getByRole("dialog", { name: `Access for ${WORKER}` });
    await panel.getByRole("button", { name: "Deactivate account" }).click();
    await panel.getByRole("textbox", { name: "Reason" }).fill("Walked out");
    await panel.getByRole("button", { name: "Continue" }).click();
    const confirm = page.getByRole("alertdialog", { name: `Deactivate ${WORKER}'s account?` });
    await expect(confirm).toContainText("is clocked in now and will not be able to clock out");
    await expect(confirm).toContainText("The shift happening now stays under their name");
    await expect(confirm).toHaveCSS("transform", "none"); // finished scaling in
    const button = confirm.getByRole("button", { name: "Deactivate account" });
    await button.scrollIntoViewIfNeeded();
    const box = (await button.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(48);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    await page.screenshot({ path: info.outputPath("phone-confirm-at-work.png") });
  });
});
