import { test, expect, type Page } from "./fixtures";

/**
 * Scheduling (sim, 2026-12-23): nobody can be saved onto two shifts at once,
 * whatever reason is typed; the list of who can work says who belongs to the
 * house and who does not before they are picked; a shift that is over changes
 * only as a correction with a written reason.
 *
 * The clock is Saturday 2026-09-12, noon Central (fixtures.ts).
 */
test.setTimeout(120_000);

const AGENCY = "00000000-0000-4000-8000-000000000001";
const CEDAR = "00000000-0000-4000-8000-000000000011";
const WILLOW = "00000000-0000-4000-8000-000000000012";
const SARAH = "00000000-0000-4000-8000-000000000201";
const ALEX = "00000000-0000-4000-8000-000000000203";
const TAYLOR = "00000000-0000-4000-8000-000000000204";
const JORDAN = "00000000-0000-4000-8000-000000000205";
const TODAY = "2026-09-12";
const YESTERDAY = "2026-09-11";

const shift = (id: string, siteId: string, staffId: string | null, title: string, from: string, to: string) => ({
  id, agencyId: AGENCY, siteId, staffId, title, startsAt: from, endsAt: to,
  status: "published", notes: null, createdBy: SARAH,
});

/** Alex worked yesterday at Cedar and works there tonight; Jordan (Willow) works tonight too; Taylor is off today. */
const SHIFTS = [
  shift("past", CEDAR, ALEX, "Past day", `${YESTERDAY}T07:00:00-05:00`, `${YESTERDAY}T15:00:00-05:00`),
  shift("tonight", CEDAR, ALEX, "Tonight", `${TODAY}T15:00:00-05:00`, `${TODAY}T22:00:00-05:00`),
  shift("open", CEDAR, null, "Open evening", `${TODAY}T16:00:00-05:00`, `${TODAY}T21:00:00-05:00`),
  shift("late", WILLOW, JORDAN, "Willow late", `${TODAY}T20:00:00-05:00`, `${TODAY}T23:00:00-05:00`),
];

async function seed(page: Page) {
  await page.addInitScript(({ agency, sarah, taylor, cedar, shifts, day }) => {
    // Once: a reload must keep what the test saved.
    if (localStorage.getItem("complyrer.hr.v1")) return;
    localStorage.setItem("complyrer.hr.v1", JSON.stringify({ [agency]: { [sarah]: {
      shifts, punches: [], corrections: [], periods: [], approvals: [], documents: [], acks: [],
      timeOff: [{
        id: "off", agencyId: agency, siteId: cedar, staffId: taylor, kind: "vacation", startsOn: day, endsOn: day,
        status: "approved", reason: "", days: [{ date: day, hours: 8 }], totalHours: 8, decidedBy: sarah,
        decidedAt: `${day}T06:00:00`, decisionNote: null, cancelledBy: null, cancelledAt: null, cancelReason: null,
        createdAt: `${day}T05:00:00`, updatedAt: `${day}T06:00:00`,
      }],
      timeOffEvents: [], requirements: [], patterns: [], policies: [], ledger: [], overtimeRules: null, swaps: [],
      kioskTokens: [], credentials: [], missedReports: [], punchRules: null, remoteGrants: [],
      staffingSeeded: true, demoHubSeeded: true, demoAccountabilitySeeded: true, demoReadinessSeeded: true,
      demoBinderSeeded: true, demoPerformanceSeeded: true,
    } } }));
    localStorage.setItem("complyra.openShifts.v1", JSON.stringify({ [agency]: { shifts: [], responses: [], awards: [] } }));
  }, { agency: AGENCY, sarah: SARAH, taylor: TAYLOR, cedar: CEDAR, shifts: SHIFTS, day: TODAY });
}

const stored = (page: Page, id: string) =>
  page.evaluate(({ agency, sarah, id }) =>
    JSON.parse(localStorage.getItem("complyrer.hr.v1")!)[agency][sarah].shifts.find((row: { id: string }) => row.id === id),
  { agency: AGENCY, sarah: SARAH, id });

const shiftCount = (page: Page) =>
  page.evaluate(({ agency, sarah }) => JSON.parse(localStorage.getItem("complyrer.hr.v1")!)[agency][sarah].shifts.length,
    { agency: AGENCY, sarah: SARAH });

async function signIn(page: Page, view: "desktop" | "mobile") {
  await seed(page);
  if (view === "desktop") await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  if (view === "desktop") {
    await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("dialog", { name: "Interactive demo tour" }).waitFor({ timeout: 3_000 }).catch(() => undefined);
    await page.keyboard.press("Escape");
  }
}

async function openTeamSchedule(page: Page) {
  await page.locator(".sidebar").getByRole("button", { name: "Employee Hub", exact: true }).click();
  await page.getByRole("tab", { name: "Team Schedule", exact: true }).click();
  return page.getByRole("tabpanel", { name: "Team Schedule", exact: true });
}

test("Team Schedule refuses a double booking and offers no reason to get past it", async ({ page }) => {
  await signIn(page, "desktop");
  const schedule = await openTeamSchedule(page);
  await schedule.getByRole("button", { name: "Add shift" }).click();
  await schedule.locator(".hub-inline-form").getByLabel("Site").click();
  await page.getByRole("option", { name: "Cedar House" }).click();
  await schedule.getByLabel("Date").fill(TODAY);
  await schedule.getByLabel("Start", { exact: true }).fill("20:30");
  await schedule.getByLabel("End", { exact: true }).fill("23:30");

  // Who belongs here, who does not, and who cannot work it, before anyone is picked.
  await schedule.getByLabel("Assign to").click();
  const outside = page.getByRole("group", { name: "Not assigned to this house: needs a reason" });
  await expect(outside.getByRole("option", { name: /Sarah Mitchell/ })).toBeVisible();
  const cannot = page.getByRole("group", { name: "Cannot work this shift" });
  for (const name of [/Alex Morgan/, /Jordan Lee/, /Taylor Reed.*On approved time off/])
    await expect(cannot.getByRole("option", { name })).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");

  // Picked while free, then the time is moved onto their other shift.
  await schedule.getByLabel("Start", { exact: true }).fill("12:30");
  await schedule.getByLabel("End", { exact: true }).fill("14:30");
  await schedule.getByLabel("Assign to").click();
  await page.getByRole("option", { name: /Alex Morgan/ }).click();
  await expect(schedule.getByTestId("shift-overlap-warning")).toHaveCount(0);
  await schedule.getByLabel("End", { exact: true }).fill("17:00");
  const clash = schedule.getByTestId("shift-overlap-warning");
  await expect(clash).toContainText("One person cannot work two shifts at once. Change the time or the person.");
  await expect(clash.getByRole("textbox")).toHaveCount(0);
  await expect(schedule.getByRole("button", { name: "Save shift" })).toBeDisabled();
  expect(await shiftCount(page)).toBe(SHIFTS.length);
});

test("the coverage board separates other-house staff and corrects a past shift only with a reason", async ({ page }) => {
  await signIn(page, "desktop");
  await page.getByRole("button", { name: "Scheduling" }).click();
  await page.getByLabel("Filter by program site").selectOption("Cedar House");
  const board = page.getByRole("region", { name: "This week's coverage" });
  const saturday = board.locator(".coverage-day").filter({ hasText: "Sat, Sep 12" });
  const friday = board.locator(".coverage-day").filter({ hasText: "Fri, Sep 11" });
  const dialog = page.getByRole("dialog");

  await saturday.locator(".coverage-shift").filter({ hasText: "Alex Morgan" }).getByRole("button", { name: "Change" }).click();
  const who = dialog.getByLabel("Who is working");
  await expect(who.locator('optgroup[label="Staff at Cedar House"]')).toContainText("Alex Morgan");
  await expect(who.locator('optgroup[label="Not assigned to Cedar House: needs a reason"]')).toContainText("Sarah Mitchell");
  for (const name of [/Jordan Lee.*Already on/, /Taylor Reed.*On approved time off/])
    await expect(who.locator('optgroup[label="Cannot work this shift"] option', { hasText: name })).toHaveAttribute("disabled", "");

  // Someone from outside the house is named as such and needs a reason.
  await who.selectOption(SARAH);
  await expect(dialog.getByText(/Sarah Mitchell: .+/).first()).toBeVisible();
  await dialog.getByRole("button", { name: "Save coverage" }).click();
  await expect(dialog).toBeVisible();
  expect(await stored(page, "tonight")).toMatchObject({ staffId: ALEX });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // Yesterday: a correction, never a quiet change or a cancel.
  const past = friday.locator(".coverage-shift").filter({ hasText: "Alex Morgan" });
  await expect(past.getByRole("button", { name: "Change", exact: true })).toHaveCount(0);
  await expect(past.getByRole("button", { name: "Cancel shift" })).toHaveCount(0);
  await past.getByRole("button", { name: "Correct past shift" }).click();
  await expect(page.getByRole("dialog", { name: "Correct a past shift" })).toBeVisible();
  const save = dialog.getByRole("button", { name: "Save correction" });
  await dialog.getByLabel(/Reason for the correction/).fill("Left an hour early");
  // Nothing moved: it must not claim a correction was logged.
  await save.click();
  await expect(dialog.getByText(/Nothing has changed yet/)).toBeVisible();
  await dialog.getByLabel("Shift ends").fill("14:00");
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(board.getByText(/^Past shift corrected: .*Alex Morgan/)).toBeVisible();
  await expect(friday.getByText("Past shift corrected: Left an hour early")).toBeVisible();
  expect(await stored(page, "past")).toMatchObject({ staffId: ALEX, correctionReason: "Left an hour early" });
});

test("Scheduling leads to publishing, swaps and Open Shifts", async ({ page }) => {
  await signIn(page, "desktop");
  for (const [button, tab] of [["Publish drafts and decide swaps", "Team Schedule"], ["Open Shifts", "Open Shifts"]]) {
    await page.locator(".sidebar").getByRole("button", { name: "Scheduling", exact: true }).click();
    const link = page.getByRole("group", { name: "More scheduling" }).getByRole("button", { name: button });
    expect(Math.round((await link.boundingBox())!.height)).toBeGreaterThanOrEqual(48);
    await link.click();
    await expect(page.getByRole("tab", { name: tab, exact: true })).toHaveAttribute("aria-selected", "true");
  }
});

test("Team Schedule corrects a past shift only with a reason", async ({ page }) => {
  await signIn(page, "desktop");
  const schedule = await openTeamSchedule(page);
  await expect(schedule.getByRole("button", { name: "Cancel shift Past day" })).toHaveCount(0);
  await expect(schedule.getByRole("button", { name: "Edit shift Past day" })).toHaveCount(0);
  await schedule.getByRole("button", { name: "Correct past shift Past day" }).click();
  await expect(schedule.getByRole("heading", { name: "Correct a past shift" })).toBeVisible();
  // Notes alone need no reason, and no correction is claimed.
  await expect(schedule.getByTestId("shift-correction")).toHaveCount(0);
  await schedule.getByPlaceholder("Bring keys").fill("Keys returned");
  await schedule.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByText("Saved. Who worked and when did not change.")).toBeVisible();
  expect(await stored(page, "past")).toMatchObject({ notes: "Keys returned", correctionReason: null });
  await schedule.getByRole("button", { name: "Correct past shift Past day" }).click();
  await schedule.getByLabel("End", { exact: true }).fill("14:00");
  await schedule.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByText(/write the reason for the correction/i).first()).toBeVisible();
  expect(Date.parse((await stored(page, "past")).endsAt)).toBe(Date.parse(`${YESTERDAY}T15:00:00-05:00`));
  await schedule.getByLabel(/Reason for the correction/).fill("Left an hour early");
  await schedule.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByText("Past shift corrected. The reason is in the activity log.")).toBeVisible();
  expect(await stored(page, "past")).toMatchObject({ correctionReason: "Left an hour early" });
});

test("Team Schedule adds a past shift to the record, with its reason", async ({ page }) => {
  await signIn(page, "desktop");
  const schedule = await openTeamSchedule(page);
  await schedule.getByRole("button", { name: "Add shift" }).click();
  // This morning, already over at noon.
  await schedule.getByLabel("Start", { exact: true }).fill("07:00");
  await schedule.getByLabel("End", { exact: true }).fill("11:00");
  const save = schedule.getByRole("button", { name: "Save past shift" });
  await expect(save).toBeVisible();
  // Yesterday evening.
  await schedule.getByLabel("Date").fill(YESTERDAY);
  await schedule.getByLabel("Start", { exact: true }).fill("16:00");
  await schedule.getByLabel("End", { exact: true }).fill("20:00");
  await schedule.getByLabel("Assign to").click();
  await page.getByRole("option", { name: /Alex Morgan/ }).click();
  await save.click();
  await expect(schedule.getByText("Write the reason for adding a past shift.")).toBeVisible();
  expect(await shiftCount(page)).toBe(SHIFTS.length);
  await schedule.getByLabel(/Reason for adding a past shift/).fill("Left off the schedule");
  await schedule.locator(".hub-shift-form").screenshot({ path: `${process.env.WALKTHROUGH_DIR}/team-schedule-add-past.png` });
  expect(Math.round((await save.boundingBox())!.height)).toBeGreaterThanOrEqual(48);
  await save.click();
  await expect(schedule.getByRole("status").filter({ hasText: /Past shift added: .*Alex Morgan/ })).toBeVisible();
  expect(await shiftCount(page)).toBe(SHIFTS.length + 1);
});

async function openPhoneScheduling(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 });
  await signIn(page, "mobile");
  const home = page.getByRole("heading", { name: "Today at Cedar House" });
  const picker = page.getByText("Select your home");
  await expect(home.or(picker).first()).toBeVisible({ timeout: 30_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Scheduling/ }).click();
}

for (const width of [390, 360]) {
  test(`phone at ${width}px: clashes cannot be picked and a past shift is corrected with a reason`, async ({ page }) => {
    await openPhoneScheduling(page, width);

    const cards = page.locator(".msh-sched-card");
    await cards.filter({ hasText: "Open evening" }).getByRole("button", { name: "Assign", exact: true }).click();
    let sheet = page.getByRole("dialog", { name: "Assign this shift" });
    await expect(sheet.getByText("Not assigned to this house")).toBeVisible();
    await expect(sheet.getByText("Already working then")).toBeVisible();
    // Jordan's clash is at the other house, and still counts.
    for (const name of ["Alex Morgan", "Jordan Lee"]) await expect(sheet.getByRole("radio", { name: new RegExp(name) })).toBeDisabled();
    await sheet.getByRole("radio", { name: /Sarah Mitchell/ }).click();
    await expect(sheet.getByRole("button", { name: "Save assignment" })).toBeDisabled();
    for (const radio of await sheet.getByRole("radio").all())
      expect(Math.round((await radio.boundingBox())!.height)).toBeGreaterThanOrEqual(48);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    const past = cards.filter({ hasText: "Past day" });
    await expect(past.getByRole("button", { name: "Cancel shift" })).toHaveCount(0);
    await past.getByRole("button", { name: "Correct past shift" }).click();
    sheet = page.getByRole("dialog", { name: "Correct a past shift" });
    await sheet.getByRole("radio", { name: /Taylor Reed/ }).click();
    const save = sheet.getByRole("button", { name: "Save correction" });
    await expect(save).toBeDisabled();
    await sheet.getByLabel(/Reason for the correction/).fill("Taylor covered");
    await save.click();
    await expect(sheet).toBeHidden();
    expect(await stored(page, "past")).toMatchObject({ staffId: TAYLOR, correctionReason: "Taylor covered" });
  });

  test(`phone at ${width}px: a new shift follows the same rules as a change`, async ({ page }) => {
    await openPhoneScheduling(page, width);
    const sheet = page.getByRole("dialog", { name: /^Assign a shift/ });
    const who = sheet.getByRole("combobox", { name: "Who is working" });
    const newest = () => page.evaluate(({ agency, sarah, known }) =>
      JSON.parse(localStorage.getItem("complyrer.hr.v1")!)[agency][sarah].shifts
        .find((row: { id: string }) => !known.includes(row.id)),
    { agency: AGENCY, sarah: SARAH, known: SHIFTS.map((row) => row.id) });

    // Tonight, over Jordan's shift at the other house.
    await page.getByRole("button", { name: "Assign a shift", exact: true }).click();
    await sheet.getByLabel("Starts").fill("22:15");
    await sheet.getByLabel("Ends").fill("23:15");
    await who.click();
    const working = page.getByRole("group", { name: "Already working then" });
    await expect(working.getByRole("option", { name: /Jordan Lee.*Already on/ })).toHaveAttribute("aria-disabled", "true");
    await page.getByRole("group", { name: "Not assigned to this house" }).getByRole("option", { name: /Sarah Mitchell/ }).click();
    await expect(sheet.getByText(/Sarah Mitchell: .*Needs a written reason/)).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const box = (await who.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    const save = sheet.getByRole("button", { name: "Save shift" });
    await expect(save).toBeDisabled();
    await sheet.getByLabel(/^Reason/).fill("Covering a sick call");
    await save.click();
    await expect(sheet).toHaveCount(0);
    expect(await newest()).toMatchObject({ staffId: SARAH, notes: expect.stringContaining("Covering a sick call") });
    expect((await newest()).notes).toContain("outside");

    // Yesterday evening is over: it is recorded as a correction, and nobody is "notified".
    await page.evaluate(({ agency, sarah, known }) => {
      const all = JSON.parse(localStorage.getItem("complyrer.hr.v1")!);
      all[agency][sarah].shifts = all[agency][sarah].shifts.filter((row: { id: string }) => known.includes(row.id));
      localStorage.setItem("complyrer.hr.v1", JSON.stringify(all));
    }, { agency: AGENCY, sarah: SARAH, known: SHIFTS.map((row) => row.id) });
    await page.getByRole("button", { name: "Assign a shift", exact: true }).click();
    await sheet.getByRole("combobox", { name: "Day" }).click();
    await page.getByRole("option", { name: /Sep 11/ }).click();
    await sheet.getByLabel("Starts").fill("16:00");
    await sheet.getByLabel("Ends").fill("20:00");
    await who.click();
    await page.getByRole("option", { name: /Alex Morgan/ }).click();
    const correct = sheet.getByRole("button", { name: "Save past shift" });
    await expect(sheet.getByText(/already ended/).first()).toBeVisible();
    await expect(correct).toBeDisabled();
    await sheet.getByLabel(/^Reason/).fill("Left off the schedule");
    await correct.click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByText(/^Past shift added: .*Alex Morgan/)).toBeVisible();
    expect(await newest()).toMatchObject({ staffId: ALEX, correctionReason: "Left off the schedule" });
  });
}
