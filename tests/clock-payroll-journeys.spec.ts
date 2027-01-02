import { readFile } from "node:fs/promises";
import { test, expect, homePickerShown, openHubSection, type Page } from "./fixtures";

/**
 * Whole journeys for the time and payroll legs, on the demo store, read from a
 * phone set to Eastern time: early clock-in to fixed timecard, an evening
 * clocked on the phone, an overnight nobody came for, and a pay period locked,
 * exported and reopened. Unit and database tests cover each rule; these prove
 * the screens carry a person from one end to the other.
 */
test.setTimeout(120_000);
test.use({ timezoneId: "America/New_York", locale: "en-US" });

const AGENCY = "00000000-0000-4000-8000-000000000001";
const CEDAR = "00000000-0000-4000-8000-000000000011";
const SARAH = "00000000-0000-4000-8000-000000000201";
const ALEX = "00000000-0000-4000-8000-000000000203";
const TAYLOR = "00000000-0000-4000-8000-000000000204";
const TODAY = "2026-09-12";
const NOON = `${TODAY}T12:00:00-05:00`;

/** "2026-09-12 07:00" on the house's clock (Central daylight time). */
const at = (stamp: string) => new Date(`${stamp.replace(" ", "T")}:00-05:00`).toISOString();
const punch = (id: string, staffId: string, kind: "in" | "out", stamp: string) => ({
  id, agencyId: AGENCY, siteId: CEDAR, staffId, kind, punchedAt: at(stamp),
  source: "web", note: null, shiftId: null, createdBy: staffId, editedAt: null, editedBy: null,
});
const shift = (id: string, staffId: string, title: string, start: string, end: string) => ({
  id, agencyId: AGENCY, siteId: CEDAR, staffId, title, startsAt: at(start), endsAt: at(end),
  status: "published", notes: null, createdBy: SARAH,
});
const period = (id: string, startsOn: string, endsOn: string) =>
  ({ id, agencyId: AGENCY, startsOn, endsOn, status: "open", lockedBy: null, lockedAt: null });

/** Only these rows: the demo's own seeds are marked as already written. */
const bucket = (rows: Record<string, unknown>) => ({
  shifts: [], punches: [], periods: [], corrections: [], approvals: [], documents: [], acks: [], timeOff: [], timeOffEvents: [],
  requirements: [], patterns: [], policies: [], ledger: [], overtimeRules: null, swaps: [], kioskTokens: [], credentials: [],
  missedReports: [], punchRules: null, remoteGrants: [], payRates: [],
  staffingSeeded: true, demoHubSeeded: true, demoAccountabilitySeeded: true, demoReadinessSeeded: true,
  demoBinderSeeded: true, demoPerformanceSeeded: true, ...rows,
});

async function signIn(page: Page, username: string, now: string) {
  await page.clock.setFixedTime(new Date(now));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Password", { exact: true })).toBeHidden({ timeout: 30_000 });
}

async function start(
  page: Page,
  input: { width: number; view: "mobile" | "desktop"; userId: string; username: string; now: string; rows: Record<string, unknown> },
) {
  await page.setViewportSize({ width: input.width, height: 780 });
  await page.addInitScript(({ agency, user, data, view }) => {
    localStorage.setItem("complyrer.viewMode", view);
    if (localStorage.getItem("complyrer.hr.v1")) return;
    localStorage.setItem("complyrer.hr.v1", JSON.stringify({ [agency]: { [user]: data } }));
  }, { agency: AGENCY, user: input.userId, data: bucket(input.rows), view: input.view });
  await signIn(page, input.username, input.now);
}

/** The phone's My Hub, whichever of its pages it opens on. */
async function openMyHub(page: Page) {
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await page.getByRole("button", { name: /My Hub/ }).first().click();
  const back = page.getByRole("button", { name: "‹ My Hub" });
  await back.or(page.getByRole("button", { name: /Full Employee Hub/ })).first().waitFor();
  if (await back.isVisible()) await back.click();
}
async function openFullHub(page: Page, section: string) {
  await openMyHub(page);
  await page.getByRole("button", { name: /Full Employee Hub/ }).click();
  await openHubSection(page, section);
}

const shot = (page: Page, name: string) => page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/${name}.png`, fullPage: true });
const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

for (const width of [320, 390]) {
  test(`an early clock-in left open is listed, fixed on the timecard, and gone, at ${width}px`, async ({ page }) => {
    await start(page, {
      width, view: "mobile", userId: SARAH, username: "sarah.mitchell", now: NOON,
      rows: {
        shifts: [shift("am", ALEX, "Morning", `${TODAY} 07:00`, `${TODAY} 11:00`)],
        punches: [punch("early", ALEX, "in", `${TODAY} 06:40`)],
        periods: [period("pp", "2026-09-10", "2026-09-23")],
      },
    });
    await openFullHub(page, "Attendance");
    const open = page.getByRole("region", { name: "Punch exceptions" });
    await expect(open.getByRole("heading", { name: "Still clocked in after their shift (1)" })).toBeVisible();
    await expect(open).toContainText("Clocked in 6:40 AM · Morning (shift ended 11:00 AM) · no clock-out yet");
    await noSidewaysScroll(page);
    await shot(page, `early-clock-in-attendance-${width}`);

    await openHubSection(page, "Exceptions");
    const fix = page.getByRole("button", { name: "Fix on the timecard" });
    await expect(fix).toHaveCount(1);
    await expect(page.getByRole("main")).toContainText("Missed clock-out");
    expect((await fix.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await fix.click();

    const punches = page.getByLabel("Punches", { exact: true });
    await expect(punches).toContainText("Clock in · Sep 12 · 6:40 AM");
    await punches.getByRole("button", { name: "Add punch" }).click();
    await punches.getByRole("combobox", { name: /Punch/ }).click();
    await page.getByRole("option", { name: "Clock out" }).click();
    // Typed on an Eastern phone; it means 11:10 at the house.
    await punches.getByLabel("Time").fill(`${TODAY}T11:10`);
    await punches.getByLabel("Reason").fill("Left at 11:10, confirmed with the shift log");
    await punches.getByRole("button", { name: "Add punch" }).click();
    await expect(punches).toContainText("Clock out · Sep 12 · 11:10 AM");
    await expect(page.getByRole("region", { name: "Timecard review" })).toContainText("4.50h total");
    await noSidewaysScroll(page);
    await shot(page, `early-clock-in-fixed-${width}`);

    await openHubSection(page, "Exceptions");
    await expect(page.getByRole("button", { name: "0 Critical exceptions" })).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText("Missed clock-out");
    await openHubSection(page, "Attendance");
    await expect(page.getByText(/Still clocked in after their shift/)).toHaveCount(0);
  });
}

test("an evening clocked on a phone in another time zone stays on the house's day", async ({ page }) => {
  await start(page, {
    width: 360, view: "mobile", userId: ALEX, username: "alex.morgan", now: `${TODAY}T20:05:00-05:00`,
    rows: {
      shifts: [shift("eve", ALEX, "Evening", `${TODAY} 20:00`, `${TODAY} 23:30`)],
      periods: [period("pp", "2026-08-30", TODAY)],
      remoteGrants: [{ staffId: ALEX, permissionKey: "hub.remote_punch", grantedBy: null, grantedAt: at("2026-09-01 08:00"), revokedAt: null, revokedBy: null }],
    },
  });
  const openClock = async () => {
    await openMyHub(page);
    await page.getByRole("button", { name: /Time clock/i }).first().click();
    await expect(page.getByRole("heading", { name: "Today's punches" })).toBeVisible();
  };
  await openClock();
  await expect(page.getByTestId("clock-shift")).toContainText("8:00 PM");
  await page.getByRole("button", { name: "Clock in", exact: true }).click();
  await expect(page.getByText("Clocked in since 8:05 PM Central.")).toBeVisible();
  await shot(page, "evening-clocked-in-360");

  // It is already tomorrow in UTC and past midnight on this phone's own clock.
  await page.getByRole("button", { name: /^Account menu/ }).click();
  await page.getByRole("menuitem", { name: /^Sign out/ }).click();
  await signIn(page, "alex.morgan", `${TODAY}T23:35:00-05:00`);
  await openClock();
  await expect(page.getByText("Clocked in since 8:05 PM Central.")).toBeVisible();
  await page.getByRole("button", { name: "Clock out", exact: true }).click();
  await expect(page.getByText("You are clocked out.")).toBeVisible();

  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "Home", exact: true }).click();
  await openFullHub(page, "My Timecard");
  const card = page.getByRole("region", { name: "My timecard" });
  await expect(card).toContainText("8:05 PM");
  await expect(card).toContainText("11:35 PM");
  await expect(card).toContainText("3.50h");
  await expect(card).not.toContainText("Sep 13");
  await noSidewaysScroll(page);
  await shot(page, "evening-my-timecard-360");
});

const OVERNIGHT = {
  shifts: [
    shift("alex-night", ALEX, "Overnight", `${TODAY} 23:00`, "2026-09-13 07:00"),
    shift("taylor-am", TAYLOR, "Morning", `${TODAY} 07:00`, `${TODAY} 11:00`),
    shift("taylor-night", TAYLOR, "Overnight", `${TODAY} 23:00`, "2026-09-13 07:00"),
  ],
  // Alex came early for the night. Taylor worked the morning and did not come back.
  punches: [
    punch("t-in", TAYLOR, "in", `${TODAY} 06:55`), punch("t-out", TAYLOR, "out", `${TODAY} 11:02`),
    punch("a-in", ALEX, "in", `${TODAY} 22:50`),
  ],
};
for (const [when, now, width] of [
  ["before midnight", `${TODAY}T23:30:00-05:00`, 390],
  ["after midnight", "2026-09-13T01:00:00-05:00", 1440],
] as const) {
  test(`an overnight nobody came for is on the Right now strip ${when}`, async ({ page }) => {
    await start(page, { width, view: "desktop", userId: SARAH, username: "sarah.mitchell", now, rows: OVERNIGHT });
    await page.evaluate(() => void (location.hash = "#/scheduling"));
    const strip = page.locator("section.right-now");
    const missing = strip.locator(".right-now-segment", { hasText: "Expected, not arrived" });
    await expect(missing).toContainText("Taylor Reed", { timeout: 20_000 });
    await expect(missing).toContainText("shift started 11:00 PM");
    await expect(missing.locator(".count-pill")).toHaveText("1");
    await expect(strip.locator(".right-now-segment", { hasText: "Clocked in now" })).toContainText("Alex Morgan");
    await noSidewaysScroll(page);
    await strip.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/overnight-not-arrived-${width}.png` });
  });
}

test("after midnight, who's here still names the overnight shift", async ({ page }) => {
  await start(page, { width: 390, view: "mobile", userId: SARAH, username: "sarah.mitchell", now: "2026-09-13T01:00:00-05:00", rows: OVERNIGHT });
  await openFullHub(page, "Attendance");
  const here = page.getByRole("region", { name: "Who's here now" });
  await expect(here.getByRole("listitem")).toHaveCount(1);
  await expect(here).toContainText("Clocked in 10:50 PM · Overnight · Cedar House");
  await noSidewaysScroll(page);
  await here.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/whos-here-overnight-390.png` });
});

for (const width of [320, 390]) {
  test(`a pay period is locked with a reason, exported and reopened, at ${width}px`, async ({ page }) => {
    await start(page, {
      width, view: "mobile", userId: SARAH, username: "sarah.mitchell", now: NOON,
      rows: {
        periods: [period("pp", "2026-08-27", "2026-09-09")],
        punches: [
          // An overnight on the period's last night belongs to it.
          punch("a-in", ALEX, "in", "2026-09-09 21:00"), punch("a-out", ALEX, "out", "2026-09-10 05:30"),
          punch("t-in", TAYLOR, "in", "2026-09-03 07:00"), punch("t-out", TAYLOR, "out", "2026-09-03 11:00"),
        ],
        approvals: [{ id: "card-alex", payPeriodId: "pp", staffId: ALEX, status: "submitted", submittedAt: at("2026-09-10 08:00"), decidedBy: null, decidedAt: null, note: null }],
        payRates: [{ id: "rate", agencyId: AGENCY, staffId: ALEX, siteId: CEDAR, hourlyRate: "17.50", updatedBy: SARAH, updatedAt: at("2026-08-01 08:00") }],
      },
    });
    await openFullHub(page, "Timecards");
    await page.getByRole("combobox", { name: /Staff/ }).click();
    await page.getByRole("option", { name: /Alex Morgan/ }).click();
    const review = page.getByRole("region", { name: "Timecard review" });
    await expect(review).toContainText("8.50h total");
    await review.getByRole("button", { name: /^Approve/ }).click();
    await expect(review).toContainText(/approved/i);

    await openHubSection(page, "Payroll");
    const payroll = page.getByRole("region", { name: "Payroll", exact: true });
    await payroll.getByRole("button", { name: "Lock period" }).click();
    const lock = page.getByTestId("payroll-close-lock");
    await expect(lock.getByTestId("payroll-close-blocker")).toHaveText([/^Taylor Reed has time in this period but hasn't submitted a timecard/]);
    await expect(lock.getByRole("button", { name: "Lock anyway" })).toBeDisabled();
    await lock.getByLabel("Why are you going ahead anyway?").fill("Payroll is due today; Taylor is paid next run");
    await noSidewaysScroll(page);
    await shot(page, `payroll-lock-${width}`);
    await lock.getByRole("button", { name: "Lock anyway" }).click();
    await expect(payroll.getByTestId("payroll-lock-override")).toContainText("Reason: Payroll is due today; Taylor is paid next run");

    await payroll.getByRole("button", { name: "Export CSV" }).click();
    const out = page.getByTestId("payroll-close-export");
    await expect(out).toContainText("In the file: 1 person, 1 row");
    await expect(out).toContainText("Total 8.50 h");
    await expect(out.locator(".payroll-close-leftout")).toContainText("Taylor Reed");
    await out.getByLabel("Why are you going ahead anyway?").fill("Taylor is paid next run");
    await noSidewaysScroll(page);
    await shot(page, `payroll-export-${width}`);
    const download = page.waitForEvent("download");
    await out.getByRole("button", { name: "Export anyway" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toContain("payroll-2026-08-27-to-2026-09-09.csv");
    const [header, ...lines] = (await readFile((await file.path())!, "utf8")).trim().split(/\r?\n/);
    expect(lines).toHaveLength(1);
    const row = Object.fromEntries(header.split(",").map((name, i) => [name, lines[0].split(",")[i]]));
    expect(row).toMatchObject({
      employee_name: "Alex Morgan", period_start: "2026-08-27", period_end: "2026-09-09",
      regular_hours: "8.5", overtime_hours: "0", total_hours: "8.5", site_name: "Cedar House", pay_rate: "17.50",
    });
    expect(row.employee_id).toMatch(/^\d+$/);
    const card = payroll.locator(".payroll-period");
    await expect(card).toContainText("Exported");

    await card.getByRole("button", { name: "Reopen period" }).click();
    await expect(card.getByRole("button", { name: "Yes, reopen" })).toBeDisabled();
    await card.getByLabel("Why are you reopening it?").fill("Taylor's card came in");
    await card.getByRole("button", { name: "Yes, reopen" }).click();
    await expect(card).toContainText("Reopened: Taylor's card came in");
    await expect(card.getByRole("button", { name: "Lock period" })).toBeEnabled();
    await expect(payroll.getByTestId("payroll-lock-override")).toHaveCount(0);
    await noSidewaysScroll(page);
    await shot(page, `payroll-reopened-${width}`);
  });
}

// Two periods made before overlaps were refused share Aug 27 – Sep 2, and the
// person was approved in both. Their files together pay the shared time once.
test("two overlapping pay periods pay a shared shift and leave day in one file only, at 390px", async ({ page }) => {
  const punches = [
    punch("a-in", ALEX, "in", "2026-08-24 08:00"), punch("a-out", ALEX, "out", "2026-08-24 16:00"),
    punch("b-in", ALEX, "in", "2026-08-31 08:00"), punch("b-out", ALEX, "out", "2026-08-31 16:00"),
    punch("c-in", ALEX, "in", "2026-09-07 08:00"), punch("c-out", ALEX, "out", "2026-09-07 16:00"),
  ];
  const approved = (payPeriodId: string, day: string, from: number) => {
    const covered = punches.slice(from, from + 4);
    return {
      id: `card-${payPeriodId}`, payPeriodId, staffId: ALEX, status: "approved", submittedAt: at(`${day} 08:00`), decidedBy: SARAH,
      decidedAt: at(`${day} 09:00`), note: null, approvedMinutes: 960, approvedOvertimeMinutes: 0,
      approvedPunchIds: covered.map((p) => p.id), approvedPunches: covered.map(({ id, kind, punchedAt }) => ({ id, kind, punchedAt })),
    };
  };
  await start(page, {
    width: 390, view: "mobile", userId: SARAH, username: "sarah.mitchell", now: NOON,
    rows: {
      periods: [
        { ...period("first", "2026-08-20", "2026-09-02"), status: "locked" },
        { ...period("second", "2026-08-27", "2026-09-09"), status: "locked" },
      ],
      punches,
      approvals: [approved("first", "2026-09-10", 0), approved("second", "2026-09-11", 2)],
      timeOff: [{
        id: "pto", agencyId: AGENCY, staffId: ALEX, kind: "pto", startsOn: "2026-09-01", endsOn: "2026-09-01", status: "approved",
        days: [{ date: "2026-09-01", hours: 8 }], note: null, decidedBy: SARAH, decidedAt: at("2026-08-20 08:00"), createdAt: at("2026-08-19 08:00"),
      }],
    },
  });
  await openFullHub(page, "Payroll");
  const payroll = page.getByRole("region", { name: "Payroll", exact: true });
  await expect(payroll.getByTestId("payroll-existing-overlaps")).toContainText("An export file pays shared time once");

  const totals: Record<string, string>[] = [];
  for (const dates of ["Aug 27", "Aug 20"]) {
    const card = payroll.locator(".payroll-period").filter({ hasText: dates });
    await card.getByRole("button", { name: "Export CSV" }).click();
    const out = page.getByTestId("payroll-close-export");
    if (dates === "Aug 27") {
      await expect(out.getByTestId("payroll-paid-elsewhere")).toContainText(
        "Alex Morgan — 8.00 h worked and 8.00 h paid leave, paid in Aug 20 – Sep 2, 2026 (locked)",
      );
      await noSidewaysScroll(page);
      await shot(page, "payroll-overlap-390");
    } else {
      await expect(out).toContainText("Total 24.00 h");
      await expect(out.getByTestId("payroll-paid-elsewhere")).toHaveCount(0);
    }
    await out.getByLabel("Why are you going ahead anyway?").fill("Made before overlaps were stopped");
    const download = page.waitForEvent("download");
    await out.getByRole("button", { name: "Export anyway" }).click();
    const [header, ...lines] = (await readFile((await (await download).path())!, "utf8")).trim().split(/\r?\n/);
    for (const line of lines) totals.push(Object.fromEntries(header.split(",").map((name, i) => [name, line.split(",")[i]])));
  }
  const sum = (column: string) => totals.reduce((acc, row) => acc + Number(row[column]), 0);
  expect([sum("regular_hours"), sum("pto_hours"), sum("total_hours")]).toEqual([24, 8, 32]);
});

test("a signature in the employee's file keeps the house's day and time", async ({ page }) => {
  await start(page, {
    width: 390, view: "mobile", userId: SARAH, username: "sarah.mitchell", now: NOON,
    rows: {
      performanceReviews: [{
        id: "review", agencyId: AGENCY, staffId: ALEX, reviewDate: "2026-09-11", periodStart: "2026-03-01", periodEnd: "2026-08-31",
        reviewerId: SARAH, reviewerName: "Sarah Mitchell", rating: "Meets expectations", strengths: "Calm", growthAreas: "Notes", goals: "On time",
        state: "acknowledged", ackSignatureName: "Alex Morgan", ackAt: at("2026-09-11 23:30"), responseNote: null, responseAt: null,
        supersedesId: null, createdAt: at("2026-09-11 09:00"), updatedAt: at("2026-09-11 23:30"),
      }],
    },
  });
  await openFullHub(page, "Performance");
  await page.getByRole("combobox", { name: /Staff|Employee/ }).first().click();
  await page.getByRole("option", { name: /Alex Morgan/ }).click();
  await expect(page.getByText(/Acknowledged by Alex Morgan on/)).toContainText("Sep 11, 2026 · 11:30 PM");
});
