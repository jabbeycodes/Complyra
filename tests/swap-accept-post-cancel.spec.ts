import { test, expect, type Page } from "./fixtures";

/**
 * Scheduling (sim, 2026-12-23). T764: a posting being written can be
 * cancelled. T768/T739: the phone schedule leads to publishing, swaps and
 * Open Shifts, and the person a swap is offered to can accept it, which the
 * manager then sees. The demo keeps one schedule per sign-in, so each side of
 * the swap is seeded on its own; the hosted path is
 * supabase/tests/shift_swap_acceptance.sql.
 */
test.setTimeout(120_000);
const AGENCY = "00000000-0000-4000-8000-000000000001";
const CEDAR = "00000000-0000-4000-8000-000000000011";
const SARAH = "00000000-0000-4000-8000-000000000201";
const ALEX = "00000000-0000-4000-8000-000000000203";
const TAYLOR = "00000000-0000-4000-8000-000000000204";
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t768-${name}.png`, fullPage: true });

async function signIn(page: Page, who: "sarah.mitchell" | "alex.morgan", view: "mobile" | "desktop", accepted: string | null = null) {
  await page.addInitScript(({ agency, owner, cedar, alex, taylor, view, accepted }) => {
    localStorage.setItem("complyrer.viewMode", view);
    localStorage.setItem(`complyrer.mobileSite.${owner}`, cedar);
    if (localStorage.getItem("complyrer.hr.v1")) return;
    const at = "2026-09-12T08:00:00-05:00";
    localStorage.setItem("complyrer.hr.v1", JSON.stringify({ [agency]: { [owner]: {
      shifts: [{
        id: "offered", agencyId: agency, siteId: cedar, staffId: taylor, title: "Cedar day",
        startsAt: "2026-09-15T07:00:00-05:00", endsAt: "2026-09-15T15:00:00-05:00", status: "published", notes: null, createdBy: owner,
      }],
      swaps: [{
        id: "swap", agencyId: agency, requesterId: taylor, offeredShiftId: "offered", requestedShiftId: null, targetStaffId: alex,
        status: "pending", decidedBy: null, decidedAt: null, decisionNote: null, createdAt: at, updatedAt: at, postedBy: taylor,
        acceptedAt: accepted,
      }],
      punches: [], corrections: [], periods: [], approvals: [], documents: [], acks: [], timeOff: [], timeOffEvents: [],
      requirements: [], patterns: [], policies: [], ledger: [], overtimeRules: null, kioskTokens: [], credentials: [],
      missedReports: [], punchRules: null, remoteGrants: [], staffingSeeded: true, demoHubSeeded: true,
      demoAccountabilitySeeded: true, demoReadinessSeeded: true, demoBinderSeeded: true, demoPerformanceSeeded: true,
    } } }));
  }, { agency: AGENCY, owner: who === "alex.morgan" ? ALEX : SARAH, cedar: CEDAR, alex: ALEX, taylor: TAYLOR, view, accepted });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(who);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Provider code")).toHaveCount(0, { timeout: 30_000 });
}
const go = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);
const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

for (const width of [320, 360, 390, 1440]) {
  test(`${width}px: a posting being written can be cancelled, and nothing is posted`, async ({ page }) => {
    await page.setViewportSize({ width, height: width > 1000 ? 1050 : 760 });
    await signIn(page, "sarah.mitchell", width > 1000 ? "desktop" : "mobile");
    await go(page, "#/hub/open-shifts");
    const opener = page.getByRole("button", { name: "Post coverage" });
    await opener.click();
    const form = page.getByRole("group", { name: "Post coverage" });
    const name = form.getByLabel("Name");
    await expect(name).toBeFocused();
    await name.fill("Half written");
    const cancel = form.getByRole("button", { name: "Cancel" });
    // A phone pins the form's buttons above the navigation; a computer keeps them at its end.
    if (width < 1000) await expect(cancel).toBeInViewport({ ratio: 1 });
    expect((await cancel.boundingBox())!.height).toBeGreaterThanOrEqual(width > 1000 ? 40 : 48);
    await noSideways(page);
    await shot(page, `post-${width}`);

    // Escape asks before dropping what was typed; Cancel is the plain way out.
    await name.press("Escape");
    await page.getByRole("alertdialog").getByRole("button", { name: "Keep editing" }).click();
    await expect(page.locator(".modal-backdrop")).toHaveCount(0);
    await expect(name).toHaveValue("Half written");
    await cancel.click();
    await expect(form).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(page.getByText("Nothing posted yet")).toBeVisible();
    await opener.click();
    await expect(name).toHaveValue("");
  });
}

for (const width of [320, 360, 390]) {
  test(`${width}px: the phone schedule leads to publishing, swaps and Open Shifts`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await signIn(page, "sarah.mitchell", "mobile");
    await go(page, "#/scheduling");
    const more = page.getByRole("group", { name: "More scheduling" });
    // all() does not wait: without this the loop checked nothing on a slow start.
    await expect(more.getByRole("button")).toHaveCount(2);
    for (const button of await more.getByRole("button").all())
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await noSideways(page);
    await shot(page, `phone-schedule-${width}`);
    await more.getByRole("button", { name: "Publish drafts and decide swaps" }).click();
    await expect(page.getByRole("heading", { name: "Team Schedule" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Shift swap approvals" })).toBeVisible();
    await go(page, "#/scheduling");
    await more.getByRole("button", { name: "Open Shifts" }).click();
    await expect(page.getByRole("button", { name: "Post coverage" })).toBeVisible();
  });
}

for (const view of ["mobile", "desktop"] as const) {
  test(`${view}: the person asked accepts a swap once`, async ({ page }) => {
    if (view === "mobile") await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, "alex.morgan", view);
    await go(page, "#/hub/schedule");
    const board = page.getByRole("region", { name: "Shift swaps" });
    const accept = board.getByRole("button", { name: "Accept" });
    await accept.click();
    await expect(board.getByText("You accepted. It is not your shift until a manager approves the swap.")).toBeVisible();
    await expect(accept).toHaveCount(0);
    await shot(page, `accepted-${view}`);
  });
}

for (const accepted of [null, "2026-09-12T09:00:00-05:00"]) {
  test(`the manager sees ${accepted ? "the yes" : "that nobody has said yes"} before approving`, async ({ page }) => {
    await signIn(page, "sarah.mitchell", "desktop", accepted);
    await go(page, "#/hub/team-schedule");
    const list = page.getByRole("region", { name: "Shift swap approvals" });
    await expect(list.getByText(accepted ? "Alex Morgan accepted." : /No yes on record from Alex Morgan/)).toBeVisible();
    await shot(page, `approve-${accepted ? "yes" : "none"}`);
    await list.getByRole("button", { name: "Decide" }).click();
    await list.getByRole("button", { name: "Approve" }).click();
    await expect(list.getByText("No pending swaps")).toBeVisible();
    // X7 (d): the change of hands is in the Activity log at once, without a reload.
    await go(page, "#/activity");
    await expect(page.getByText(/^Shift changed: .+ for Alex Morgan$/)).toHaveCount(1);
    await shot(page, `activity-${accepted ? "yes" : "none"}`);
  });
}
