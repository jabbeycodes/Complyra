import { test, expect, type Page } from "./fixtures";

/**
 * Scheduling tab + compliance-first Overview (founder directives,
 * 2026-10-28):
 *  1. The manager Overview LEADS with the house-compliance donuts — the
 *     donut panel is the first content section, scoped to the manager's
 *     own house(s), and the Right Now strip no longer sits on it.
 *  2. A top-level Scheduling tab (managers only) carries the strip plus
 *     the house coverage board, filterable by program site: switching
 *     the picker re-scopes every segment and the board.
 *
 * The strip segments reuse the seeded two-home state from
 * tests/right-now-strip.spec.ts (Willow + Cedar on Saturday 2026-09-12):
 * Jordan Lee (Willow) clocked in 6:45 AM; Alex Morgan (Cedar) expected
 * and not arrived; Taylor Reed (Cedar) out on approved Vacation.
 */

const AGENCY = "00000000-0000-4000-8000-000000000001";
const CEDAR = "00000000-0000-4000-8000-000000000011";
const WILLOW = "00000000-0000-4000-8000-000000000012";
const SARAH = "00000000-0000-4000-8000-000000000201";
const JAMES = "00000000-0000-4000-8000-000000000202";
const ALEX = "00000000-0000-4000-8000-000000000203";
const TAYLOR = "00000000-0000-4000-8000-000000000204";
const JORDAN = "00000000-0000-4000-8000-000000000205";
const CASEY = "00000000-0000-4000-8000-000000000206";
const DAY = "2026-09-12";

function hrBucket() {
  return {
    shifts: [
      {
        id: "shift-jordan",
        agencyId: AGENCY,
        siteId: WILLOW,
        staffId: JORDAN,
        title: "Day shift",
        startsAt: `${DAY}T07:00:00`,
        endsAt: `${DAY}T15:00:00`,
        status: "published",
        notes: null as string | null,
        createdBy: JAMES,
      },
      {
        id: "shift-alex",
        agencyId: AGENCY,
        siteId: CEDAR,
        staffId: ALEX,
        title: "Day shift",
        startsAt: `${DAY}T07:00:00`,
        endsAt: `${DAY}T15:00:00`,
        status: "published",
        notes: null as string | null,
        createdBy: SARAH,
      },
    ],
    punches: [
      {
        id: "punch-jordan-in",
        agencyId: AGENCY,
        siteId: WILLOW,
        staffId: JORDAN,
        kind: "in",
        punchedAt: `${DAY}T06:45:00`,
        source: "kiosk_pin",
        note: null,
        shiftId: "shift-jordan",
      },
    ],
    corrections: [],
    periods: [],
    approvals: [],
    documents: [],
    acks: [],
    timeOff: [
      {
        id: "to-taylor-vacation",
        agencyId: AGENCY,
        siteId: CEDAR,
        staffId: TAYLOR,
        kind: "vacation",
        startsOn: DAY,
        endsOn: DAY,
        status: "approved",
        reason: "",
        days: [{ date: DAY, hours: 8 }],
        totalHours: 8,
        decidedBy: SARAH,
        decidedAt: `${DAY}T06:00:00`,
        decisionNote: null,
        cancelledBy: null,
        cancelledAt: null,
        cancelReason: null,
        createdAt: `${DAY}T05:00:00`,
        updatedAt: `${DAY}T06:00:00`,
      },
    ],
    timeOffEvents: [],
    requirements: [],
    patterns: [],
    policies: [],
    ledger: [],
    overtimeRules: null,
    swaps: [],
    kioskTokens: [],
    credentials: [],
    missedReports: [],
    punchRules: null,
    remoteGrants: [],
  };
}

async function seedStores(page: Page, bucket = hrBucket()) {
  await page.addInitScript(
    ({ agency, james, sarah, bucket }) => {
      // The local HR store self-seeds demo hub/staffing/readiness rows
      // into any bucket missing its seeded flags (hrStore load gates) —
      // including extra shifts for these same demo people on this same
      // day, which merged with the rows below and listed Alex Morgan
      // twice in the right-now strip. Mark the bucket seeded so the
      // store stays hermetic: only this test's rows drive the strip.
      const hermetic = {
        ...bucket,
        staffingSeeded: true,
        demoHubSeeded: true,
        demoAccountabilitySeeded: true,
        demoReadinessSeeded: true,
        demoBinderSeeded: true,
        demoPerformanceSeeded: true,
      };
      const hr = {
        [agency]: { [james]: hermetic, [sarah]: hermetic },
      };
      localStorage.setItem("complyrer.hr.v1", JSON.stringify(hr));
      const open = {
        [agency]: { shifts: [], responses: [], awards: [] },
      };
      localStorage.setItem("complyra.openShifts.v1", JSON.stringify(open));
    },
    { agency: AGENCY, james: JAMES, sarah: SARAH, bucket },
  );
}

async function signIn(page: Page, username = "sarah.mitchell") {
  // These specs assert on the desktop layout, including at phone
  // width. Since PR #134 a phone sign-in lands in the mobile shell;
  // the desktop layout is what a user gets after picking "Desktop
  // view" once — the pick persists (the app reads
  // complyrer.viewMode at boot), so seed it before the app loads.
  await page.addInitScript(() => {
    localStorage.setItem("complyrer.viewMode", "desktop");
  });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  // At phone width sign-in lands in the mobile shell (PR #134) — its
  // header is the banner landmark; the desktop topbar only exists in
  // the desktop layout. Accept either.
  await expect(
    page.getByRole("banner").or(page.locator(".topbar")),
  ).toBeVisible({ timeout: 15_000 });
  await page
    .getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ state: "visible", timeout: 3_000 })
    .catch(() => undefined);
  await page.keyboard.press("Escape");
}

async function openScheduling(page: Page) {
  await page.getByRole("button", { name: "Scheduling" }).click();
  await expect(
    page.getByRole("heading", { name: "Scheduling" }),
  ).toBeVisible({ timeout: 15_000 });
}

test("house manager Overview leads with their house's compliance donut", async ({
  page,
}) => {
  await signIn(page, "james.wilson");

  const donuts = page.locator("section.house-compliance");
  await expect(donuts).toBeVisible({ timeout: 15_000 });
  await expect(donuts.getByText("House compliance")).toBeVisible();

  // The donut card is for the manager's own house only, with the score in
  // words and numbers — never color alone.
  await expect(donuts.getByText("Willow House")).toBeVisible();
  await expect(donuts.getByText("Cedar House")).toHaveCount(0);
  await expect(donuts.getByText(/% current/)).toBeVisible();
  await expect(donuts.locator("figure.status-mix")).toHaveCount(1);

  // DOM order: the donut panel precedes the stat grid and the personal
  // queue — it is the first content on the page.
  const order = await page.evaluate(() => {
    const first = document.querySelector("section.house-compliance");
    const statGrid = document.querySelector(".stat-grid");
    const queue = document.querySelector("section.personal-queue");
    if (!first || !statGrid || !queue) return 0;
    const beforeStat =
      first.compareDocumentPosition(statGrid) &
      Node.DOCUMENT_POSITION_FOLLOWING;
    const beforeQueue =
      first.compareDocumentPosition(queue) &
      Node.DOCUMENT_POSITION_FOLLOWING;
    return beforeStat && beforeQueue ? 1 : -1;
  });
  expect(order).toBe(1);

  // The Right Now strip has moved off the Overview.
  await expect(page.locator("section.right-now")).toHaveCount(0);
});

test("administrator Overview shows every house's donut, filter narrows it", async ({
  page,
}) => {
  await signIn(page, "sarah.mitchell");

  const donuts = page.locator("section.house-compliance");
  await expect(donuts).toBeVisible({ timeout: 15_000 });
  await expect(donuts.locator(".house-compliance-card")).toHaveCount(2);
  await expect(donuts.getByText("Willow House")).toBeVisible();
  await expect(donuts.getByText("Cedar House")).toBeVisible();

  await page.getByLabel("Filter by site").selectOption({ label: "Cedar House" });
  await expect(donuts.locator(".house-compliance-card")).toHaveCount(1);
  await expect(donuts.getByText("Cedar House")).toBeVisible();
  await expect(donuts.getByText("Willow House")).toHaveCount(0);
});

test("Scheduling tab re-scopes the strip and the board by program site", async ({
  page,
}) => {
  await seedStores(page);
  await signIn(page, "sarah.mitchell");
  await openScheduling(page);

  const strip = page.locator("section.right-now");
  await expect(strip).toBeVisible({ timeout: 15_000 });
  // All sites by default: both houses' people appear.
  await expect(strip.getByText("Jordan Lee")).toBeVisible();
  await expect(strip.getByText("Alex Morgan")).toBeVisible();
  await expect(strip.getByText("Taylor Reed")).toBeVisible();
  // No single house picked yet, so the board shows its choose-a-site state.
  await expect(
    page.locator("section.coverage-board").getByText("House coverage"),
  ).toBeVisible();

  const picker = page.getByLabel("Filter by program site");
  await picker.selectOption({ label: "Cedar House" });
  await expect(strip.getByText("Alex Morgan")).toBeVisible();
  await expect(strip.getByText("Taylor Reed")).toBeVisible();
  await expect(strip.getByText("Jordan Lee")).toHaveCount(0);
  await expect(
    page.locator("section.coverage-board").getByText("Cedar House coverage"),
  ).toBeVisible({ timeout: 15_000 });

  await picker.selectOption({ label: "Willow House" });
  await expect(strip.getByText("Jordan Lee")).toBeVisible();
  await expect(strip.getByText("Alex Morgan")).toHaveCount(0);
  await expect(strip.getByText("Taylor Reed")).toHaveCount(0);
  await expect(
    page.locator("section.coverage-board").getByText("Willow House coverage"),
  ).toBeVisible({ timeout: 15_000 });
});

test("house manager's Scheduling filter holds only their house, preselected", async ({
  page,
}) => {
  await seedStores(page);
  await signIn(page, "james.wilson");
  await openScheduling(page);

  const picker = page.getByLabel("Filter by program site");
  const options = await picker.locator("option").allTextContents();
  expect(options).toEqual(["Willow House"]);
  await expect(picker).toHaveValue("Willow House");

  const strip = page.locator("section.right-now");
  await expect(strip.getByText("Jordan Lee")).toBeVisible();
  await expect(strip.getByText("Alex Morgan")).toHaveCount(0);
  await expect(
    page.locator("section.coverage-board").getByText("Willow House coverage"),
  ).toBeVisible({ timeout: 15_000 });
});

test("Scheduling page does not overflow a phone-width viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedStores(page);
  await signIn(page, "james.wilson");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await openScheduling(page);
  await expect(page.locator("section.right-now")).toBeVisible({
    timeout: 15_000,
  });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("overnight coverage agrees across the week and schedule views", async ({ page }) => {
  test.setTimeout(60_000);
  await page.clock.setFixedTime(new Date("2026-09-12T03:00:00-05:00"));
  const bucket = hrBucket();
  bucket.shifts = Array.from({ length: 5 }, (_, index) => {
    const date = `2026-09-${String(6 + index).padStart(2, "0")}`;
    return {
      id: `base-shift-${index}`,
      agencyId: AGENCY,
      siteId: CEDAR,
      staffId: SARAH,
      title: "Day shift",
      startsAt: `${date}T06:00:00-05:00`,
      endsAt: `${date}T14:00:00-05:00`,
      status: "published",
      notes: index === 0 ? "Overtime approved: Coverage reason from an older save" : null,
      createdBy: SARAH,
    };
  });
  await seedStores(page, bucket);
  await signIn(page);

  const sidebar = page.locator(".sidebar");
  const board = page.getByRole("region", { name: "This week's coverage" });
  const friday = board.locator(".coverage-day").filter({ hasText: "Fri, Sep 11" });
  const saturday = board.locator(".coverage-day").filter({ hasText: "Sat, Sep 12" });
  const dialog = page.getByRole("dialog");
  const save = dialog.getByRole("button", { name: "Save coverage" });
  const continued = "00:00 to 06:00 · continued";

  async function openCoverage() {
    await openScheduling(page);
    await page.getByLabel("Filter by program site").selectOption("Cedar House");
    await expect(board.locator(".coverage-hours-value").first()).toBeVisible();
  }

  await openCoverage();
  await expect(board.getByText("40 h").first()).toBeVisible();
  await expect(board.getByText("Overtime reason: Coverage reason from an older save")).toBeVisible();
  await friday.getByRole("button", { name: "Add someone" }).click();
  await dialog.getByLabel("Who is working").selectOption(SARAH);
  await dialog.getByRole("button", { name: "Use overnight hours" }).click();
  // Set the exact span independently of the demo site's configured house hours.
  await dialog.getByLabel("Shift starts").fill("22:00");
  await dialog.getByLabel("Shift ends").fill("06:00");
  await expect(dialog.getByText(/48 h this week with this shift/)).toBeVisible();
  await dialog.getByLabel("Reason").fill("Coverage gap");
  await expect(save).toBeEnabled();

  // Submit twice in the same turn, before a re-render can disable the button
  // or a refreshed overlap check can see the first write.
  await save.evaluate((button: HTMLButtonElement) => {
    button.form!.requestSubmit(button);
    button.form!.requestSubmit(button);
  });

  await expect(dialog).toBeHidden();
  await expect(friday.locator(".coverage-shift")).toHaveCount(1);
  await expect(saturday.locator(".coverage-shift")).toHaveCount(1);
  await expect(friday.getByText("22:00 to 24:00 · continues next day")).toBeVisible();
  await expect(saturday.getByText(continued)).toBeVisible();
  await expect(friday.getByText(/Overnight 10:00 p\.m\.–12:00 a\.m\. · .*note due/)).toBeVisible();
  await expect(saturday.getByText(/Overnight 12:00–6:00 a\.m\. · .*note due/)).toBeVisible();
  await expect(saturday.getByText(/Overnight 12:00–6:00 a\.m\. · Not covered/)).toHaveCount(0);
  await expect(board.getByText(/Overtime approved/i)).toHaveCount(0);
  // D72/T586: the demo DSP has unmet readiness requirements, so the board
  // records every override the manager's one reason covered. An administrator
  // is not one of the house's staff, so that is recorded too.
  await expect(saturday.getByText("Overtime reason · Covering from outside this house · Published while NOT READY: Coverage gap")).toBeVisible();
  await expect(board.getByText(/48 h · Overtime/)).toBeVisible();

  await saturday.getByRole("button", { name: "Change" }).click();
  await expect(dialog.getByText(/48 h this week with this shift/)).toBeVisible();
  await dialog.getByLabel("Shift ends").fill("05:00");
  await expect(dialog.getByText(/47 h this week with this shift/)).toBeVisible();
  await expect(dialog.getByLabel("Reason")).toHaveValue("Coverage gap");
  await save.click();
  await expect(dialog).toBeHidden();
  const editedContinuation = "00:00 to 05:00 · continued";
  await expect(saturday.getByText(editedContinuation)).toBeVisible();
  await expect(friday.getByText("22:00 to 24:00 · continues next day")).toBeVisible();
  await expect(board.getByText(/47 h · Overtime/)).toBeVisible();

  async function checkHub(visible: boolean) {
    await sidebar.getByRole("button", { name: "Employee Hub", exact: true }).click();
    for (const name of ["Team Schedule", "My Schedule"]) {
      await page.getByRole("tab", { name, exact: true }).click();
      const schedule = page.getByRole("tabpanel", { name, exact: true });
      await expect(schedule.getByText(/Day shift/).first()).toBeVisible();
      await expect(schedule.getByText(editedContinuation, { exact: false })).toHaveCount(visible ? 1 : 0);
      await expect(schedule.getByText("22:00 to 24:00 · continues next day", { exact: false })).toHaveCount(visible ? 1 : 0);
      await expect(schedule.getByText(/Overtime approved|cancelled/i)).toHaveCount(0);
    }
  }

  await checkHub(true);
  await page.evaluate(({ staff, site }) => {
    localStorage.setItem(`complyrer.mobileSite.${staff}`, site);
  }, { staff: SARAH, site: CEDAR });
  await sidebar.getByRole("button", { name: "Mobile view" }).click();
  await expect(page.getByRole("heading", { name: "Today at Cedar House" })).toBeVisible();
  const homeShift = page.getByRole("button", { name: /Your shift ·/ });
  await homeShift.click();

  const mobileCards = page.locator(".msh-sched-card");
  const carriedCard = mobileCards.filter({ hasText: editedContinuation });
  await expect(mobileCards.filter({ hasText: "22:00 to 24:00 · continues next day" })).toHaveCount(1);
  await carriedCard.getByRole("button", { name: "Cancel shift" }).click();
  // T588: taking a published shift off asks first.
  await page.getByRole("dialog", { name: "Cancel this shift?" }).getByRole("button", { name: "Yes, cancel the shift" }).click();
  await expect(mobileCards.filter({ hasText: "22:00 to 24:00 · continues next day" })).toHaveCount(0);
  await expect(carriedCard).toHaveCount(0);
  await page.getByRole("button", { name: "‹ Home", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today at Cedar House" })).toBeVisible();
  await expect(homeShift).toHaveCount(0);

  await page.getByRole("button", { name: /^Account menu/ }).click();
  await page.getByRole("menuitem", { name: "Desktop view" }).click();
  await openCoverage();
  await expect(friday.locator(".coverage-shift")).toHaveCount(0);
  await expect(saturday.locator(".coverage-shift")).toHaveCount(0);
  await expect(saturday.getByText(/Overnight 12:00–6:00 a\.m\. · Not covered/)).toBeVisible();
  await expect(board.getByText("40 h").first()).toBeVisible();
  await checkHub(false);
});

test("Scheduling Change preserves and updates a saved reason shared with Hub Edit", async ({ page }) => {
  const title = "Coverage regression shift";
  const originalReason = "Covering a staffing gap";
  const updatedReason = "Covering a vacant shift";
  const prefix = "Overtime reason: ";
  const bucket = hrBucket();
  bucket.shifts = [{
    ...bucket.shifts[1],
    id: "shift-with-reason",
    title,
    staffId: SARAH,
    startsAt: `${DAY}T08:00:00-05:00`,
    endsAt: `${DAY}T16:00:00-05:00`,
    status: "scheduled",
    notes: prefix + originalReason,
  }];
  await seedStores(page, bucket);
  await signIn(page);

  await openScheduling(page);
  await page.getByLabel("Filter by program site").selectOption("Cedar House");
  const board = page.getByRole("region", { name: "This week's coverage" });
  const change = board.getByRole("button", { name: "Change", exact: true });
  const dialog = page.getByRole("dialog", { name: "Change this shift" });
  const reason = dialog.getByRole("textbox", { name: "Reason" });
  const save = dialog.getByRole("button", { name: "Save coverage" });
  const storedShift = () => page.evaluate(({ agency, owner }) =>
    JSON.parse(localStorage.getItem("complyrer.hr.v1")!)[agency][owner].shifts
      .find((shift: { id: string }) => shift.id === "shift-with-reason"),
  { agency: AGENCY, owner: SARAH });

  await change.click();
  await expect(reason).toHaveValue(originalReason);
  await expect(dialog.getByLabel("Who is working")).toHaveValue(SARAH);
  await expect(dialog.getByLabel("Shift starts")).toHaveValue("08:00");
  await expect(dialog.getByLabel("Shift ends")).toHaveValue("16:00");
  await save.click();
  await expect(dialog).toBeHidden();
  expect(await storedShift()).toMatchObject({ title, status: "scheduled", notes: prefix + originalReason });

  await change.click();
  await reason.fill(updatedReason);
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(board.getByText(prefix + updatedReason)).toBeVisible();
  expect(await storedShift()).toMatchObject({ title, notes: prefix + updatedReason });

  await page.locator(".sidebar").getByRole("button", { name: "Employee Hub", exact: true }).click();
  await page.getByRole("tab", { name: "Team Schedule", exact: true }).click();
  const schedule = page.getByRole("tabpanel", { name: "Team Schedule", exact: true });
  await schedule.getByRole("button", { name: `Edit shift ${title}`, exact: true }).click();
  const notes = schedule.getByRole("textbox", { name: "Notes" });
  await expect(notes).toHaveValue(prefix + updatedReason);
  await notes.fill("Updated in Hub");
  await schedule.getByRole("button", { name: "Save shift" }).click();
  await expect(notes).toBeHidden();
  expect(await storedShift()).toMatchObject({ title, notes: "Updated in Hub" });
});
