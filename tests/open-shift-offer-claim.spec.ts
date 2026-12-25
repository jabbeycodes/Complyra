import { test, expect, type Page } from "./fixtures";

/**
 * Sim finding 2026-12-25: phone Scheduling counted uncovered shifts and sent
 * people to Open Shifts, which had none to claim, because uncovered hours are
 * not postings until someone offers them. The schedule now says so and offers
 * them itself, and what it offers is what staff can claim.
 */
test.setTimeout(120_000);
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/offer-claim-${name}.png`, fullPage: true });
const height = async (target: ReturnType<Page["locator"]>) => Math.round((await target.boundingBox())!.height);

async function signIn(page: Page, username: string, view: "mobile" | "desktop") {
  await page.addInitScript((mode) => localStorage.setItem("complyrer.viewMode", mode), view);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Provider code")).toHaveCount(0, { timeout: 30_000 });
}

for (const view of ["mobile", "desktop"] as const) {
  test(`uncovered hours offered on the phone schedule can be claimed by staff (${view} Open Shifts)`, async ({ page, context }) => {
    // Sunday noon: the week is ahead and the demo staffs only some of it.
    const sunday = new Date("2026-09-06T12:00:00-05:00");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.setFixedTime(sunday);
    await signIn(page, "sarah.mitchell", "mobile");
    const home = page.getByRole("heading", { name: "Today at Cedar House" });
    const picker = page.getByText("Select your home");
    await expect(home.or(picker).first()).toBeVisible({ timeout: 30_000 });
    if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
    await expect(home).toBeVisible();

    // Nothing offered: Open Shifts is empty and says why.
    await page.evaluate(() => void (location.hash = "#/hub/open-shifts"));
    await expect(page.getByText("No open shifts right now")).toBeVisible();
    await expect(page.getByText(/appear here only after someone offers them/)).toBeVisible();

    await page.evaluate(() => void (location.hash = "#/scheduling"));
    const open = page.getByRole("region", { name: /^Open shifts \(/ });
    await expect(open).toContainText("1 shift has not been offered to staff, so nobody can claim it yet.");
    await expect(open).toContainText(/they are not in Open Shifts and nobody can claim them yet/);
    const gaps = async () => Number((await open.innerText()).match(/Not covered: (\d+) shift/)![1]);
    const before = await gaps();

    const offer = page.getByRole("button", { name: /^Offer to staff: Mon, Sep 7, 10:00 PM/ });
    expect(await height(offer)).toBeGreaterThanOrEqual(48);
    await shot(page, `before-${view}`);
    await offer.click();
    const confirm = page.getByRole("alertdialog", { name: "Offer this shift to staff?" });
    await expect(confirm).toContainText("Cedar House");
    await confirm.getByRole("button", { name: "Not now" }).click();
    expect(await gaps()).toBe(before);
    await expect(page.locator(".modal-backdrop")).toHaveCount(0);
    await offer.click();
    await confirm.getByRole("button", { name: "Yes, offer it" }).click();
    await expect(open.getByRole("heading")).toHaveText("Open shifts (2)");
    await expect(open).toContainText("1 shift is offered to staff in Open Shifts.");
    expect(await gaps()).toBe(before - 1);
    await expect(offer).toHaveCount(0);
    await shot(page, `after-${view}`);

    // The person who posted it is told where it went.
    await page.evaluate(() => void (location.hash = "#/hub/open-shifts"));
    await expect(page.getByText(/You posted 1 shift that is still open/)).toBeVisible();

    // Another person at the same agency signs in: the shift is there to claim.
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Sign out/ }).click();
    await expect(page.getByLabel("Provider code")).toBeVisible();
    const staff = await context.newPage();
    await staff.setViewportSize(view === "mobile" ? { width: 390, height: 844 } : { width: 1440, height: 1050 });
    await staff.clock.setFixedTime(sunday);
    await signIn(staff, "alex.morgan", view);
    await staff.evaluate(() => void (location.hash = "#/hub/open-shifts"));
    const claim = staff.getByRole("button", { name: "Pick up Coverage" });
    await expect(claim).toBeVisible({ timeout: 30_000 });
    expect(await height(claim)).toBeGreaterThanOrEqual(view === "mobile" ? 48 : 40);
    await shot(staff, `claim-${view}`);
    await claim.click();
    await expect(staff.getByText("Coverage is on your schedule.")).toBeVisible();
    await expect(claim).toHaveCount(0);
  });
}
