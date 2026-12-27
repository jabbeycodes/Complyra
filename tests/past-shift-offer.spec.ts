import { test, expect, reloadWithDemoEdit, type Page } from "./fixtures";
import { ROLE_TEMPLATES } from "../src/data/permissions";

/**
 * PR #593 follow-up: hours that have started or ended cannot be claimed, so
 * neither the phone schedule nor the desktop board offers them, and the counts
 * leave them out. The demo leaves Cedar House's Friday 3–11 PM shift with
 * nobody on it.
 */
test.setTimeout(120_000);
const central = (day: string, time: string) => new Date(`2026-09-${day}T${time}:00-05:00`);
const VIEWS = [
  { view: "mobile", width: 390, height: 844 },
  { view: "desktop", width: 1440, height: 1050 },
] as const;
type View = (typeof VIEWS)[number]["view"];

async function openSchedule(page: Page, view: View) {
  if (view === "mobile") {
    const home = page.getByRole("heading", { name: "Today at Cedar House" });
    const picker = page.getByText("Select your home");
    const board = page.getByRole("region", { name: /^Open shifts \(/ });
    // A reload comes back to the schedule itself.
    await expect(home.or(picker).or(board).first()).toBeVisible({ timeout: 30_000 });
    if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
    await expect(home.or(board).first()).toBeVisible();
    await page.evaluate(() => void (location.hash = "#/scheduling"));
    await expect(board).toBeVisible();
  } else {
    await page.keyboard.press("Escape");
    await page.locator(".sidebar").getByRole("button", { name: "Scheduling", exact: true }).click();
    await page.getByLabel("Filter by program site").selectOption("Cedar House");
  }
  await expect(day(page, view, "Fri, Sep 11")).toContainText("3:00");
}

async function signIn(page: Page, { view, width, height }: (typeof VIEWS)[number], at: Date) {
  await page.setViewportSize({ width, height });
  await page.clock.setFixedTime(at);
  await page.addInitScript((mode) => localStorage.setItem("complyrer.viewMode", mode), view);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Provider code")).toHaveCount(0, { timeout: 30_000 });
  await openSchedule(page, view);
}

const day = (page: Page, view: View, heading: string) =>
  page
    .locator(view === "mobile" ? "section.msh-day-group" : ".coverage-day")
    .filter({ has: page.getByRole("heading", { name: new RegExp(`^${heading}`) }) });
/** Every control that offers hours: "Offer to staff" and the board's "Offer open hours to staff". */
const offers = (scope: Page | ReturnType<Page["locator"]>) => scope.getByRole("button", { name: /^Offer / });
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/past-offer-${name}.png`, fullPage: true });

for (const size of VIEWS) {
  const { view } = size;

  test(`midweek, only hours still ahead can be offered (${view})`, async ({ page }) => {
    await signIn(page, size, central("09", "12:00"));
    for (const past of ["Sun, Sep 6", "Mon, Sep 7", "Tue, Sep 8"]) await expect(offers(day(page, view, past))).toHaveCount(0);
    for (const ahead of ["Thu, Sep 10", "Fri, Sep 11"]) await expect(offers(day(page, view, ahead)).first()).toBeVisible();
    await expect(day(page, view, "Fri, Sep 11").getByRole("button", { name: "Offer to staff", exact: true })).toBeVisible();
    if (view === "mobile") {
      // The count is the hours that can be offered, one button each.
      const open = page.getByRole("region", { name: /^Open shifts \(/ });
      const counted = Number((await open.innerText()).match(/Not covered: (\d+) shift/)![1]);
      await expect(page.getByRole("button", { name: /^Offer to staff: / })).toHaveCount(counted);
      await expect(open).toContainText("1 shift has not been offered to staff");
    }
    await shot(page, `midweek-${view}`);
  });

  test(`a schedule left open stops offering a shift once it starts, then ends (${view})`, async ({ page }) => {
    await signIn(page, size, central("11", "14:59"));
    const friday = day(page, view, "Fri, Sep 11");
    const offer = friday.getByRole("button", { name: "Offer to staff", exact: true });
    await expect(offer).toBeVisible();
    await expect(friday).toContainText("Open, not offered to staff");

    // Nothing is reloaded: the page is only looked at again.
    const lookAgainAt = async (at: Date) => {
      await page.clock.setFixedTime(at);
      await page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));
    };
    await lookAgainAt(central("11", "15:00"));
    await expect(offer).toHaveCount(0);
    await expect(friday).toContainText("Open, already started");
    if (view === "mobile") {
      const open = page.getByRole("region", { name: /^Open shifts \(/ });
      await expect(open).toContainText("1 shift has already started, so it can no longer be offered to staff.");
      await expect(open).not.toContainText("has not been offered to staff");
    }
    await shot(page, `started-${view}`);

    // The person keeps the page in use until then: 15 idle minutes sign them out.
    const later = central("12", "12:00");
    for (let at = central("11", "15:10"); at < later; at = new Date(at.getTime() + 10 * 60_000)) {
      await page.clock.setFixedTime(at);
      await page.mouse.move(100 + (at.getTime() / 600_000) % 2, 100);
    }
    await lookAgainAt(later);
    await expect(friday).toContainText("Ended with nobody assigned");
    await expect(offers(friday)).toHaveCount(0);
    await expect(friday.getByRole("button", { name: "Correct past shift" }).first()).toBeVisible();
    await shot(page, `ended-${view}`);
  });

  test(`nothing is offered without the schedule permission (${view})`, async ({ page }) => {
    await signIn(page, size, central("09", "12:00"));
    await expect(offers(page).first()).toBeVisible();
    await reloadWithDemoEdit(page, (db, templates) => {
      db.agencyRoles = db.agencies.flatMap((agency: { id: string }) =>
        templates.map((row) => ({
          ...row,
          agencyId: agency.id,
          permissions: { ...row.permissions, "hub.manage_schedule": false },
        })),
      );
    }, ROLE_TEMPLATES);
    await openSchedule(page, view);
    const friday = day(page, view, "Fri, Sep 11");
    await expect(friday).toContainText("Open, not offered to staff");
    await expect(offers(page)).toHaveCount(0);
    if (view === "desktop") {
      await friday.getByRole("button", { name: "Add someone" }).click();
      await expect(page.getByLabel("Who is working").locator('option[value="__open__"]')).toHaveCount(0);
    }
    await shot(page, `no-permission-${view}`);
  });
}
