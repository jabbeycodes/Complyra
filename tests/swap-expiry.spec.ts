import { test, expect, type Page } from "./fixtures";

/**
 * T807 and T832 (sim, 2026-12-29 and 30): a swap whose shift has passed is
 * kept and says Expired, with nothing left to press, and the decision note
 * starts blank. The demo clock is noon on Sept 12, 2026.
 */
test.setTimeout(120_000);
const AGENCY = "00000000-0000-4000-8000-000000000001";
const CEDAR = "00000000-0000-4000-8000-000000000011";
const SARAH = "00000000-0000-4000-8000-000000000201";
const ALEX = "00000000-0000-4000-8000-000000000203";
const TAYLOR = "00000000-0000-4000-8000-000000000204";

async function open(page: Page, who: "sarah.mitchell" | "alex.morgan", width: number, hash: string) {
  await page.setViewportSize({ width, height: width > 1000 ? 1050 : 760 });
  await page.addInitScript(({ agency, owner, cedar, alex, taylor, view }) => {
    localStorage.setItem("complyrer.viewMode", view);
    localStorage.setItem(`complyrer.mobileSite.${owner}`, cedar);
    if (localStorage.getItem("complyrer.hr.v1")) return;
    const shift = (id: string, title: string, day: string) => ({
      id, agencyId: agency, siteId: cedar, staffId: taylor, title, startsAt: `${day}T07:00:00-05:00`, endsAt: `${day}T15:00:00-05:00`,
      status: "published", notes: null, createdBy: owner,
    });
    const swap = (id: string, targetStaffId: string | null) => ({
      id: `swap-${id}`, agencyId: agency, requesterId: taylor, offeredShiftId: id, requestedShiftId: null, targetStaffId, status: "pending",
      decidedBy: null, decidedAt: null, decisionNote: null, createdAt: "2026-08-10T08:00:00-05:00", updatedAt: "2026-08-10T08:00:00-05:00",
      postedBy: taylor, acceptedAt: null,
    });
    const empty = ["punches", "corrections", "periods", "approvals", "documents", "acks", "timeOff", "timeOffEvents", "requirements",
      "patterns", "policies", "ledger", "kioskTokens", "credentials", "missedReports", "remoteGrants"];
    localStorage.setItem("complyrer.hr.v1", JSON.stringify({ [agency]: { [owner]: {
      ...Object.fromEntries(empty.map((key) => [key, []])), overtimeRules: null, punchRules: null, staffingSeeded: true, demoHubSeeded: true,
      demoAccountabilitySeeded: true, demoReadinessSeeded: true, demoBinderSeeded: true, demoPerformanceSeeded: true,
      shifts: [shift("days-ago", "Cedar passed", "2026-09-09"), shift("weeks-ago", "Cedar long past", "2026-08-20"), shift("ahead", "Cedar ahead", "2026-09-15")],
      swaps: [swap("days-ago", alex), swap("weeks-ago", alex), swap("ahead", null)],
    } } }));
  }, { agency: AGENCY, owner: who === "alex.morgan" ? ALEX : SARAH, cedar: CEDAR, alex: ALEX, taylor: TAYLOR, view: width > 1000 ? "desktop" : "mobile" });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(who);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Provider code")).toHaveCount(0, { timeout: 30_000 });
  await page.evaluate((to) => void (location.hash = to), hash);
}

async function expectExpired(page: Page, list: ReturnType<Page["getByRole"]>) {
  for (const title of ["Cedar passed", "Cedar long past"]) {
    const row = list.getByRole("listitem").filter({ hasText: title });
    await expect(row.getByText("Expired", { exact: true })).toBeVisible();
    await expect(row).toContainText("This shift has passed, so the swap can no longer go ahead.");
    await expect(row.getByRole("button")).toHaveCount(0);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}

for (const width of [320, 390, 1440]) {
  test(`${width}px: the manager's list keeps swaps past their shift as expired, and a note starts blank`, async ({ page }) => {
    await open(page, "sarah.mitchell", width, "#/hub/team-schedule");
    const list = page.getByRole("region", { name: "Shift swap approvals" });
    await expectExpired(page, list);
    await list.scrollIntoViewIfNeeded();
    await list.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/swap-expired-manager-${width}.png` });

    const ahead = list.getByRole("listitem").filter({ hasText: "Cedar ahead" });
    await ahead.getByRole("button", { name: "Decide" }).click();
    const note = ahead.getByLabel("Note (optional)");
    await expect(note).toHaveValue("");
    await expect(note).not.toHaveAttribute("placeholder", /.+/);
    await expect(ahead.getByRole("button", { name: "Approve" })).toBeDisabled();
    await ahead.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/swap-decide-note-${width}.png` });
  });
}

test("390px: the person asked sees it expired, with nothing to accept", async ({ page }) => {
  await open(page, "alex.morgan", 390, "#/hub/schedule");
  const board = page.getByRole("region", { name: "Shift swaps" });
  await expect(board.getByRole("heading", { name: "Expired swaps offered to you (2)" })).toBeVisible();
  await expectExpired(page, board);
  await expect(board.getByRole("button", { name: "Accept" })).toHaveCount(0);
  await board.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/swap-expired-staff-390.png` });
});
