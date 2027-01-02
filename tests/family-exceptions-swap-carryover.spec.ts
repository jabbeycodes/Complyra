import { test, expect, type Page } from "./fixtures";

/**
 * Four journeys on a phone, end to end on the demo store: a family link and
 * its replacement, exception counts and the timecards behind them, a shift
 * swap and a coverage posting, and year-end leave carryover after HR turned
 * the policy off. Unit and database tests hold each rule; these follow a
 * person from one screen to the next. Demo sign-ins only.
 */
test.setTimeout(120_000);

const AGENCY = "00000000-0000-4000-8000-000000000001";
const CEDAR = "00000000-0000-4000-8000-000000000011";
const SARAH = "00000000-0000-4000-8000-000000000201";
const ALEX = "00000000-0000-4000-8000-000000000203";
const TAYLOR = "00000000-0000-4000-8000-000000000204";
const FIRST_PERSON = "plans/00000000-0000-4000-8000-000000000101";
const SECOND_PERSON = "plans/00000000-0000-4000-8000-000000000102";
const HR_KEY = "complyrer.hr.v1";

/** "2026-09-12 07:00" on the house's clock (Central daylight time). */
const at = (stamp: string) => new Date(`${stamp.replace(" ", "T")}:00-05:00`).toISOString();
const shift = (id: string, staffId: string, title: string, start: string, end: string) => ({
  id, agencyId: AGENCY, siteId: CEDAR, staffId, title, startsAt: at(start), endsAt: at(end),
  status: "published", notes: null, createdBy: SARAH,
});
const clockIn = (id: string, staffId: string, stamp: string) => ({
  id, agencyId: AGENCY, siteId: CEDAR, staffId, kind: "in", punchedAt: at(stamp),
  source: "web", note: null, shiftId: null, createdBy: staffId, editedAt: null, editedBy: null,
});
const period = (id: string, startsOn: string, endsOn: string) =>
  ({ id, agencyId: AGENCY, startsOn, endsOn, status: "open", lockedBy: null, lockedAt: null });

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/legs-${name}.png`, fullPage: true });
const go = (page: Page, address: string) => page.evaluate((to) => void (location.hash = `#/${to}`), address);
const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "no sideways scroll").toBeLessThanOrEqual(0);

/** Only these schedule and pay rows: the demo's own are marked as already written. */
async function seed(page: Page, userId: string, rows: Record<string, unknown>) {
  await page.addInitScript(({ key, agency, cedar, userId, rows }) => {
    localStorage.setItem(`complyrer.mobileSite.${userId}`, cedar);
    if (localStorage.getItem(key)) return;
    const lists = ["shifts", "punches", "corrections", "periods", "approvals", "documents", "acks", "timeOff", "timeOffEvents",
      "requirements", "patterns", "policies", "ledger", "swaps", "kioskTokens", "credentials", "missedReports", "remoteGrants", "payRates"];
    const seeded = ["staffing", "demoHub", "demoAccountability", "demoReadiness", "demoBinder", "demoPerformance"];
    localStorage.setItem(key, JSON.stringify({ [agency]: { [userId]: {
      ...Object.fromEntries(lists.map((name) => [name, []])),
      ...Object.fromEntries(seeded.map((name) => [`${name}Seeded`, true])),
      overtimeRules: null, punchRules: null, ...rows,
    } } }));
  }, { key: HR_KEY, agency: AGENCY, cedar: CEDAR, userId, rows });
}

async function signIn(page: Page, username: string, width: number) {
  await page.setViewportSize({ width, height: 780 });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Provider code")).toHaveCount(0, { timeout: 30_000 });
  if (width < 1000) await expect(page.locator(".msh-main").first()).toBeVisible({ timeout: 30_000 });
}

/* ------------------------------ family link ------------------------------ */

const familyCard = (page: Page) => page.getByRole("region", { name: "Family access" });
async function giveAccess(page: Page, name: string, username: string) {
  const card = familyCard(page);
  await card.getByRole("button", { name: "Give family access" }).click();
  await card.getByLabel("Their name").fill(name);
  await card.getByLabel("Username they will sign in with").fill(username);
  await card.getByRole("button", { name: "Give access" }).click();
}
/** Taps Copy link in the same moment it is drawn, as a quick thumb would. */
const tapCopyWhenDrawn = (page: Page) => page.evaluate(() => {
  const tap = () => {
    const button = [...document.querySelectorAll<HTMLButtonElement>(".family-link-panel button")].find((b) => b.textContent?.trim() === "Copy link");
    if (!button) return false;
    (window as { copyTop?: number }).copyTop = button.getBoundingClientRect().top + scrollY;
    button.click();
    return true;
  };
  const watch = new MutationObserver(() => { if (tap()) watch.disconnect(); });
  watch.observe(document.body, { childList: true, subtree: true });
});

for (const width of [320, 390]) {
  test(`${width}px: a family link copied at once says Copied; its replacement starts over, and only that one opens`, async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await signIn(page, "sarah.mitchell", width);
    await go(page, FIRST_PERSON);
    const card = familyCard(page);
    const field = card.getByLabel("One-time link");
    const copied = card.getByRole("button", { name: "Copied" });
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());

    await tapCopyWhenDrawn(page);
    await giveAccess(page, "A Relative", "a.relative");
    const row = card.getByRole("listitem").filter({ hasText: "Username a.relative" });
    await expect(row).toBeVisible();
    await expect(copied).toBeVisible();
    const first = await field.inputValue();
    expect(first).toMatch(/#\/family-activate\/[0-9a-f]{64}$/);
    expect(await clipboard()).toBe(first);
    // It stays above the list, where the thumb already is.
    await expect(row.getByLabel("One-time link")).toHaveCount(0);
    const top = await copied.evaluate((b) => b.getBoundingClientRect().top + scrollY);
    expect(Math.abs(top - (await page.evaluate(() => (window as { copyTop?: number }).copyTop!)))).toBeLessThanOrEqual(1);
    expect((await copied.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await fits(page);
    await card.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/legs-family-copied-${width}.png` });

    await row.getByRole("button", { name: "New link" }).click();
    await expect(field).not.toHaveValue(first);
    await expect(field).toHaveCount(1);
    await expect(row.getByLabel("One-time link")).toBeVisible();
    await expect(copied).toHaveCount(0);
    expect(await clipboard(), "the old link is still what was copied").toBe(first);
    await row.getByRole("button", { name: "Copy link" }).click();
    await expect(copied).toBeVisible();
    const second = await field.inputValue();
    expect(await clipboard()).toBe(second);

    // Again, in the same place: this one has not been copied either.
    await row.getByRole("button", { name: "New link" }).click();
    await expect(field).not.toHaveValue(second);
    await expect(row.getByRole("button", { name: "Copy link" })).toBeVisible();
    await expect(copied).toHaveCount(0);
    const last = await field.inputValue();
    await fits(page);
    await card.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/legs-family-replaced-${width}.png` });

    const relative = await context.newPage();
    for (const replaced of [first, second]) {
      await relative.goto(replaced);
      await expect(relative.getByText(/was already used, or was turned off/)).toBeVisible();
      await relative.goto("about:blank");
    }
    await relative.goto(last);
    await expect(relative.getByLabel("Choose a password", { exact: false }).first()).toBeVisible();
  });
}

test("a family link made on one person's chart is not shown on the next person's", async ({ page }) => {
  await signIn(page, "sarah.mitchell", 390);
  await go(page, FIRST_PERSON);
  await giveAccess(page, "A Relative", "a.relative");
  await expect(familyCard(page).getByLabel("One-time link")).toBeVisible();
  const chart = page.getByRole("main").getByRole("heading", { level: 1 });
  const before = await chart.first().textContent();

  await go(page, SECOND_PERSON);
  await expect(chart.first()).not.toHaveText(before!);
  await expect(familyCard(page).getByText("No one has family access yet.")).toBeVisible();
  await familyCard(page).screenshot({ path: `${process.env.WALKTHROUGH_DIR}/legs-family-next-person.png` });
  await expect(familyCard(page).getByLabel("One-time link")).toHaveCount(0);
  await expect(familyCard(page).getByRole("button", { name: "Give family access" })).toBeVisible();
});

/* --------------------------- exception counts ---------------------------- */

const punches = (page: Page) => page.getByLabel("Punches", { exact: true });
/** Never clocked out: the first day the count covers, one inside it, and the day before it starts. */
const LEFT_OPEN = {
  shifts: [
    shift("s-first", ALEX, "Day", "2026-08-30 07:00", "2026-08-30 15:00"),
    shift("s-mid", TAYLOR, "Day", "2026-09-04 07:00", "2026-09-04 15:00"),
    shift("s-before", TAYLOR, "Day", "2026-08-29 07:00", "2026-08-29 15:00"),
  ],
  punches: [
    clockIn("p-first", ALEX, "2026-08-30 07:00"),
    clockIn("p-mid", TAYLOR, "2026-09-04 07:00"),
    clockIn("p-before", TAYLOR, "2026-08-29 07:00"),
  ],
};
const count = (page: Page, n: number) => page.getByRole(/* a link on Attendance, a button in the queue */ "main").locator(".hub-exc-tile")
  .filter({ hasText: "Critical exceptions" }).filter({ hasText: new RegExp(`^${n}`) });
const rows = (page: Page) => page.getByRole("list", { name: "Exceptions" }).locator(".hub-exc-row");

for (const width of [320, 390]) {
  test(`${width}px: an exception count opens what it counted, and fixing one on its timecard lowers it`, async ({ page }) => {
    // A pay period begins today, so the current one holds none of them.
    await seed(page, SARAH, { ...LEFT_OPEN, periods: [period("now", "2026-09-12", "2026-09-25"), period("last", "2026-08-29", "2026-09-11")] });
    await signIn(page, "sarah.mitchell", width);
    await go(page, "hub/attendance");
    await count(page, 2).click();
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).filter({ hasText: "Aug 30, 2026" })).toHaveCount(1);
    await expect(count(page, 2)).toBeVisible();
    await fits(page);
    await shot(page, `exceptions-counted-${width}`);

    await rows(page).filter({ hasText: "Aug 30, 2026" }).getByRole("button", { name: "Fix on the timecard" }).click();
    await expect(punches(page)).toContainText("Clock in · Aug 30 · 7:00 AM");
    await punches(page).getByRole("button", { name: "Add punch" }).click();
    await punches(page).getByRole("combobox", { name: /Punch/ }).click();
    await page.getByRole("option", { name: "Clock out" }).click();
    await punches(page).getByLabel("Time").fill("2026-08-30T15:00");
    await punches(page).getByLabel("Reason").fill("Left at 3, confirmed with the shift log");
    await punches(page).getByRole("button", { name: "Add punch" }).click();
    await expect(page.getByRole("region", { name: "Timecard review" })).toContainText("8.00h total");
    await fits(page);

    await go(page, "hub/attendance");
    await count(page, 1).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText("Sep 4, 2026");
  });

  test(`${width}px: Fix on the timecard says so when no pay period holds that day`, async ({ page }) => {
    await seed(page, SARAH, { ...LEFT_OPEN, periods: [period("now", "2026-09-12", "2026-09-25"), period("short", "2026-09-08", "2026-09-11")] });
    await signIn(page, "sarah.mitchell", width);
    await go(page, "hub/exceptions");
    await rows(page).filter({ hasText: "Sep 4, 2026" }).getByRole("button", { name: "Fix on the timecard" }).click();
    const review = page.getByRole("region", { name: "Timecard review" });
    await expect(review).toContainText("Taylor Reed");
    await shot(page, `exceptions-no-period-${width}`);
    await expect(review).toContainText("No pay period includes Sep 4, 2026");
    await expect(review).toContainText("Add a pay period that includes it under Payroll");
    await fits(page);

    // What it says to do works.
    await go(page, "hub/payroll");
    await page.getByLabel("Starts").fill("2026-08-28");
    await page.getByLabel("Ends").fill("2026-09-07");
    await page.getByRole("button", { name: "Create period" }).click();
    await expect(page.getByText(/Aug 28, 2026 – Sep 7, 2026/).first()).toBeVisible();
    await go(page, "hub/exceptions");
    await rows(page).filter({ hasText: "Sep 4, 2026" }).getByRole("button", { name: "Fix on the timecard" }).click();
    await expect(punches(page)).toContainText("Clock in · Sep 4 · 7:00 AM");
  });
}

/* ------------------------- swaps and coverage ---------------------------- */

const OFFER = shift("offered", TAYLOR, "Cedar day", "2026-09-15 07:00", "2026-09-15 15:00");
const swapFor = (over: Record<string, unknown> = {}) => ({
  id: "swap", agencyId: AGENCY, requesterId: TAYLOR, offeredShiftId: "offered", requestedShiftId: null, targetStaffId: ALEX,
  status: "pending", decidedBy: null, decidedAt: null, decisionNote: null, createdAt: at("2026-09-12 08:00"),
  updatedAt: at("2026-09-12 08:00"), postedBy: TAYLOR, acceptedAt: null, ...over,
});
const board = (page: Page) => page.getByRole("region", { name: "Shift swaps" });
const savedSwap = (page: Page, owner: string) => page.evaluate(({ key, agency, owner }) =>
  JSON.parse(localStorage.getItem(key)!)[agency][owner].swaps[0], { key: HR_KEY, agency: AGENCY, owner });

test("someone who already works then cannot accept, unless that is the shift they give in exchange", async ({ page }) => {
  await seed(page, ALEX, {
    shifts: [OFFER, shift("mine", ALEX, "Cedar late", "2026-09-15 14:00", "2026-09-15 22:00")],
    swaps: [swapFor(), swapFor({ id: "trade", requestedShiftId: "mine" })],
  });
  await signIn(page, "alex.morgan", 320);
  await go(page, "hub/schedule");
  const offers = board(page).getByRole("listitem");
  const plain = offers.filter({ hasText: "Open claim" });
  const trade = offers.filter({ hasText: "Wants in exchange" });
  await expect(plain).toContainText(/already work/);
  await expect(plain.getByRole("button", { name: "Accept" })).toHaveCount(0);
  await trade.getByRole("button", { name: "Accept" }).click();
  await expect(trade).toContainText("You accepted. It is not your shift until a manager approves the swap.");
  await fits(page);
  await shot(page, "swap-double-book-320");
});

test("approving a swap cannot double-book the person who said yes", async ({ page }) => {
  // Alex was free when they said yes; a shift was given to them since.
  await seed(page, SARAH, {
    shifts: [OFFER, shift("since", ALEX, "Cedar late", "2026-09-15 14:00", "2026-09-15 22:00")],
    swaps: [swapFor({ acceptedAt: at("2026-09-12 09:00") })],
  });
  await signIn(page, "sarah.mitchell", 390);
  await go(page, "hub/team-schedule");
  const list = page.getByRole("region", { name: "Shift swap approvals" });
  await expect(list).toContainText("Alex Morgan accepted.");
  await list.getByRole("button", { name: "Decide" }).click();
  await list.getByRole("button", { name: "Approve" }).click();
  await expect(list.getByRole("alert")).toBeVisible();
  expect((await savedSwap(page, SARAH)).status).toBe("pending");
  await fits(page);
  await shot(page, "swap-approve-clash-390");
});

for (const width of [320, 390]) {
  test(`${width}px: Escape closes an empty coverage posting at once, and drops a started one only when told to`, async ({ page }) => {
    await seed(page, SARAH, {});
    await signIn(page, "sarah.mitchell", width);
    await go(page, "hub/open-shifts");
    const opener = page.getByRole("button", { name: "Post coverage" });
    const form = page.getByRole("group", { name: "Post coverage" });
    await opener.click();
    await expect(form.getByLabel("Name")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);

    await opener.click();
    await form.getByLabel("Name").fill("Half written");
    await page.keyboard.press("Escape");
    const ask = page.getByRole("alertdialog");
    await shot(page, `coverage-escape-${width}`);
    await ask.getByRole("button", { name: "Close without saving" }).click();
    await expect(form).toHaveCount(0);
    // The dialog takes any press beside it until it has faded out.
    await expect(ask).toHaveCount(0);
    await expect(page.getByText("Nothing posted yet")).toBeVisible();
    await opener.click();
    await expect(form.getByLabel("Name")).toHaveValue("");
  });
}

/* --------------------------- leave carryover ----------------------------- */

const policy = (id: string, cap: number, from: string, active: boolean) => ({
  id, agencyId: AGENCY, leaveType: "pto", tenureBands: [{ minYears: 0, maxYears: null, hoursPerPeriod: 4 }], carryoverCapHours: cap,
  carryoverBasis: "calendar_year", effectiveFrom: from, effectiveTo: null, active, createdBy: SARAH, createdAt: at(`${from} 08:00`), updatedAt: at(`${from} 08:00`),
});
const earned = (staffId: string, hours: number) => ({
  id: `earned-${staffId}`, agencyId: AGENCY, staffId, payPeriodId: null, periodStart: "2026-06-01", leaveType: "pto",
  accrued: hours, used: 0, adjustment: 0, balance: hours, note: null, createdAt: at("2026-06-01 08:00"),
});
const balances = (page: Page, owner: string) => page.evaluate(({ key, agency, owner }) => {
  const total: Record<string, number> = {};
  for (const e of JSON.parse(localStorage.getItem(key)!)[agency][owner].ledger) total[e.staffId] = (total[e.staffId] ?? 0) + e.accrued - e.used + e.adjustment;
  return total;
}, { key: HR_KEY, agency: AGENCY, owner });

for (const width of [320, 390]) {
  test(`${width}px: with every leave policy off, balances stand until HR confirms, then the last policy's limit applies once`, async ({ page }) => {
    await page.clock.setFixedTime(new Date("2027-01-05T10:00:00-06:00"));
    // The older policy's limit (10) must not be the one used.
    await seed(page, SARAH, { policies: [policy("old", 10, "2025-01-01", false), policy("last", 40, "2026-03-01", false)], ledger: [earned(ALEX, 100), earned(TAYLOR, 12.5)] });
    await signIn(page, "sarah.mitchell", width);
    await go(page, "hub/payroll");
    const card = page.getByRole("region", { name: "Leave carryover" });
    const lines = card.getByRole("list", { name: "Carryover into 2027" }).getByRole("listitem");
    await expect(lines).toHaveCount(2);
    await expect(lines.filter({ hasText: "Alex Morgan" })).toContainText("100 hours. Keeps 40, loses 60.");
    await expect(lines.filter({ hasText: "Taylor Reed" })).toContainText("12.5 hours. Keeps all of it.");
    await expect(card.getByText("Limit from the last policy (started Mar 1, 2026), now inactive.")).toHaveCount(2);
    await fits(page);
    await card.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/legs-carryover-list-${width}.png` });

    // Asking and backing out changes nothing.
    await card.getByRole("button", { name: "Run 2027 carryover" }).click();
    await expect(card).toContainText("2 people keep 52.5 hours. 60 hours are removed. This can be done only once for 2027.");
    await card.getByRole("button", { name: "Cancel" }).click();
    expect(await balances(page, SARAH)).toEqual({ [ALEX]: 100, [TAYLOR]: 12.5 });

    await card.getByRole("button", { name: "Run 2027 carryover" }).click();
    const confirm = card.getByRole("button", { name: "Yes, run it" });
    expect((await confirm.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await confirm.click();
    await expect(card).toContainText("Done for 2027.");
    expect(await balances(page, SARAH)).toEqual({ [ALEX]: 40, [TAYLOR]: 12.5 });
    await fits(page);
    await card.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/legs-carryover-done-${width}.png` });

    await page.reload();
    await go(page, "hub/payroll");
    await expect(card).toContainText("Done for 2027.");
    await expect(card.getByRole("button", { name: "Run 2027 carryover" })).toHaveCount(0);
    expect(await balances(page, SARAH)).toEqual({ [ALEX]: 40, [TAYLOR]: 12.5 });
  });
}
