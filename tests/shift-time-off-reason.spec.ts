import { test, expect, type Page } from "./fixtures";

/**
 * Approved time off: nobody is put on a shift during it without a written
 * reason, on any desktop screen that saves a shift. The local store refuses
 * the same writes the database does, so a screen that forgot to send the
 * reason would fail here.
 *
 * The clock is Saturday 2026-09-12, noon Central (fixtures.ts). Taylor is off
 * on Sunday the 13th; their two shifts were saved before that was approved.
 */
test.setTimeout(120_000);

const AGENCY = "00000000-0000-4000-8000-000000000001";
const CEDAR = "00000000-0000-4000-8000-000000000011";
const SARAH = "00000000-0000-4000-8000-000000000201";
const TAYLOR = "00000000-0000-4000-8000-000000000204";
const OFF = "2026-09-13";

const shift = (id: string, from: string, to: string, status: string) => ({
  id, agencyId: AGENCY, siteId: CEDAR, staffId: TAYLOR, title: id, startsAt: `${OFF}T${from}:00-05:00`,
  endsAt: `${OFF}T${to}:00-05:00`, status, notes: null, createdBy: SARAH,
});

async function signIn(page: Page) {
  await page.addInitScript(({ agency, sarah, taylor, cedar, shifts, day }) => {
    localStorage.setItem("complyrer.viewMode", "desktop");
    if (localStorage.getItem("complyrer.hr.v1")) return;
    localStorage.setItem("complyrer.hr.v1", JSON.stringify({ [agency]: { [sarah]: {
      shifts, punches: [], corrections: [], periods: [], approvals: [], documents: [], acks: [],
      timeOff: [{
        id: "off", agencyId: agency, siteId: cedar, staffId: taylor, kind: "vacation", startsOn: day, endsOn: day,
        status: "approved", reason: "", days: [{ date: day, hours: 8 }], totalHours: 8, decidedBy: sarah,
        decidedAt: "2026-09-10T06:00:00", decisionNote: null, cancelledBy: null, cancelledAt: null, cancelReason: null,
        createdAt: "2026-09-10T05:00:00", updatedAt: "2026-09-10T06:00:00",
      }],
      timeOffEvents: [], requirements: [], patterns: [], policies: [], ledger: [], overtimeRules: null, swaps: [],
      kioskTokens: [], credentials: [], missedReports: [], punchRules: null, remoteGrants: [],
      staffingSeeded: true, demoHubSeeded: true, demoAccountabilitySeeded: true, demoReadinessSeeded: true,
      demoBinderSeeded: true, demoPerformanceSeeded: true,
    } } }));
    localStorage.setItem("complyra.openShifts.v1", JSON.stringify({ [agency]: { shifts: [], responses: [], awards: [] } }));
  }, {
    agency: AGENCY, sarah: SARAH, taylor: TAYLOR, cedar: CEDAR, day: OFF,
    shifts: [shift("Morning", "07:00", "11:00", "published"), shift("Draft evening", "16:00", "20:00", "scheduled")],
  });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("dialog", { name: "Interactive demo tour" }).waitFor({ timeout: 3_000 }).catch(() => undefined);
  await page.keyboard.press("Escape");
}

const stored = (page: Page, id: string) =>
  page.evaluate(({ agency, sarah, id }) =>
    JSON.parse(localStorage.getItem("complyrer.hr.v1")!)[agency][sarah].shifts.find((row: { id: string }) => row.id === id),
  { agency: AGENCY, sarah: SARAH, id });

test("the coverage board keeps the written reason with the shift", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Scheduling" }).click();
  await page.getByLabel("Filter by program site").selectOption("Cedar House");
  const board = page.getByRole("region", { name: "This week's coverage" });
  // The board's weeks run Sunday to Saturday.
  await board.getByRole("button", { name: /next week/i }).click();
  const row = board.locator(".coverage-day").filter({ hasText: "Sun, Sep 13" }).locator(".coverage-shift").filter({ hasText: "7:00" });
  await row.getByRole("button", { name: "Change" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Shift ends").fill("12:00");
  await expect(dialog.getByText("Taylor Reed has approved time off then. Say why they are working it.")).toBeVisible();
  await dialog.getByRole("button", { name: "Save coverage" }).click();
  await expect(dialog.getByText("Add the reason before saving: it is kept with the shift.")).toBeVisible();
  expect((await stored(page, "Morning")).timeOffReason ?? null).toBeNull();
  await dialog.getByLabel("Reason", { exact: true }).fill("Offered to come in");
  await dialog.getByRole("button", { name: "Save coverage" }).click();
  await expect(dialog).toBeHidden();
  const saved = await stored(page, "Morning");
  expect(saved.timeOffReason).toBe("Offered to come in");
  expect(saved.notes).toContain("Working approved time off");
});

test("Team Schedule asks for the reason when a shift is changed and when a draft is published", async ({ page }) => {
  await signIn(page);
  await page.locator(".sidebar").getByRole("button", { name: "Employee Hub", exact: true }).click();
  await page.getByRole("tab", { name: "Team Schedule", exact: true }).click();
  const schedule = page.getByRole("tabpanel", { name: "Team Schedule", exact: true });
  const morning = schedule.getByRole("button", { name: "Edit shift Morning" });
  await expect(schedule.getByText("Loading shifts…")).toHaveCount(0);
  if (!(await morning.isVisible())) await schedule.getByRole("button", { name: "Next week" }).click();
  await morning.click();
  const hold = schedule.getByTestId("shift-time-off");
  // Nothing has changed yet, so nothing is asked.
  await expect(schedule.getByLabel("End", { exact: true })).toHaveValue("11:00");
  await expect(hold).toHaveCount(0);
  await schedule.getByLabel("End", { exact: true }).fill("12:00");
  await expect(hold).toContainText("Taylor Reed has approved time off then.");
  await schedule.getByRole("button", { name: "Save and notify" }).click();
  await expect(schedule.locator(".hub-inline-form .hub-error")).toContainText("Write the reason they are working it, or choose someone else.");
  await schedule.locator(".sched-reason textarea").first().fill("Offered to come in");
  await schedule.getByRole("button", { name: "Save and notify" }).click();
  await expect(schedule.locator(".sched-saved")).toContainText("Saved and published.");
  expect((await stored(page, "Morning")).timeOffReason).toBe("Offered to come in");

  await schedule.getByRole("button", { name: /Review and publish 1 draft/ }).click();
  const review = page.getByRole("dialog", { name: "Publish this week" });
  await expect(review.getByText("Taylor Reed has approved time off then.")).toBeVisible();
  await review.getByLabel("Publish anyway (needs a reason)").check();
  const publish = review.getByRole("button", { name: /Publish 1 shift and notify staff/ });
  await expect(publish).toBeDisabled();
  await review.getByRole("textbox").fill("No one else is trained");
  await publish.click();
  await expect(schedule.locator(".sched-saved")).toContainText("Published 1 shift.");
  expect(await stored(page, "Draft evening")).toMatchObject({ status: "published", timeOffReason: "No one else is trained" });
});
