import { test, expect, homePickerShown, openHubSection, type Page } from "./fixtures";

/**
 * Phone Timecards (sim, 2026-12-27): the Pay period picker cut its label off
 * before the state ("... 2026 (o…"), so open or closed could not be read
 * without opening the list. And the punch rows had only ever been looked at
 * empty: here they carry an added, an edited and a plain punch.
 *
 * The clock is Saturday 2026-09-12, noon Central (fixtures.ts).
 */
test.setTimeout(90_000);
test.use({ timezoneId: "America/Chicago", locale: "en-US" });

const AGENCY = "00000000-0000-4000-8000-000000000001";
const CEDAR = "00000000-0000-4000-8000-000000000011";
const SARAH = "00000000-0000-4000-8000-000000000201";
const ALEX = "00000000-0000-4000-8000-000000000203";

const PERIODS = [
  { id: "pp-open", startsOn: "2026-09-10", endsOn: "2026-09-23", status: "open" },
  { id: "pp-locked", startsOn: "2026-08-27", endsOn: "2026-09-09", status: "locked" },
  { id: "pp-exported", startsOn: "2026-08-13", endsOn: "2026-08-26", status: "exported" },
].map((p) => ({ ...p, agencyId: AGENCY, lockedBy: null, lockedAt: null }));

const punch = (id: string, staffId: string, kind: "in" | "out", at: string, extra = {}) => ({
  id, agencyId: AGENCY, siteId: CEDAR, staffId, kind, punchedAt: new Date(at).toISOString(),
  source: "web", note: null, shiftId: null, createdBy: staffId, editedAt: null, editedBy: null, ...extra,
});
/** One worked day each: clocked in, the clock-in then edited, the clock-out added by a manager. */
const workedDay = (staffId: string) => [
  punch(`${staffId}-in`, staffId, "in", "2026-09-10T07:00:00-05:00", { editedAt: "2026-09-11T14:15:00.000Z", editedBy: SARAH }),
  punch(`${staffId}-out`, staffId, "out", "2026-09-10T15:30:00-05:00", { source: "manager", createdBy: SARAH }),
  punch(`${staffId}-in2`, staffId, "in", "2026-09-11T07:00:00-05:00"),
  punch(`${staffId}-out2`, staffId, "out", "2026-09-11T15:00:00-05:00"),
];

async function openHub(page: Page, width: number, section: string, periods: object[] = PERIODS) {
  await page.setViewportSize({ width, height: 740 });
  await page.addInitScript(({ agency, sarah, alex, cedar, periods, punches }) => {
    if (localStorage.getItem("complyrer.hr.v1")) return;
    localStorage.setItem("complyrer.hr.v1", JSON.stringify({ [agency]: { [sarah]: {
      shifts: [{
        id: "worked", agencyId: agency, siteId: cedar, staffId: alex, title: "Day", startsAt: "2026-09-10T07:00:00-05:00",
        endsAt: "2026-09-10T15:00:00-05:00", status: "published", notes: null, createdBy: sarah,
      }],
      punches, periods, corrections: [], approvals: [], documents: [], acks: [],
      timeOff: [], timeOffEvents: [], requirements: [], patterns: [], policies: [], ledger: [], overtimeRules: null, swaps: [],
      kioskTokens: [], credentials: [], missedReports: [], punchRules: null, remoteGrants: [],
      staffingSeeded: true, demoHubSeeded: true, demoAccountabilitySeeded: true, demoReadinessSeeded: true,
      demoBinderSeeded: true, demoPerformanceSeeded: true,
    } } }));
  }, { agency: AGENCY, sarah: SARAH, alex: ALEX, cedar: CEDAR, periods, punches: [...workedDay(ALEX), ...workedDay(SARAH)] });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await page.getByRole("button", { name: /My Hub/ }).first().click();
  const toHubHome = page.getByRole("button", { name: "‹ My Hub" });
  const fullHub = page.getByRole("button", { name: /Full Employee Hub/ });
  await toHubHome.or(fullHub).first().waitFor();
  if (await toHubHome.isVisible()) await toHubHome.click();
  await fullHub.click();
  await openHubSection(page, section);
}

const picker = (page: Page) => page.getByRole("combobox", { name: /Pay period/ });

/** Every painted line of the chosen label sits inside the picker, with nothing cut. */
async function expectReadsWhole(page: Page, label: string, width: number) {
  const state = label.slice(label.indexOf("("));
  await expect(picker(page)).toContainText(state);
  const seen = await picker(page).evaluate((trigger) => {
    const value = trigger.querySelector(".app-select-value-stack > :not(.app-select-sizer)")!;
    const words = document.createRange();
    words.selectNodeContents(value);
    const box = trigger.getBoundingClientRect(), text = words.getBoundingClientRect(), shown = value.getBoundingClientRect();
    const arrow = trigger.querySelector("svg")!.getBoundingClientRect();
    return {
      height: box.height, left: box.left, right: box.right,
      cut: value.scrollWidth > value.clientWidth || value.scrollHeight > value.clientHeight
        || text.right > shown.right + 1 || text.top < box.top || text.bottom > box.bottom,
      underArrow: text.right > arrow.left,
      page: document.documentElement.scrollWidth,
    };
  });
  expect(seen.cut, `"${label}" is cut off`).toBe(false);
  expect(seen.underArrow, "text runs under the arrow").toBe(false);
  expect(seen.height).toBeGreaterThanOrEqual(48);
  expect(seen.left).toBeGreaterThanOrEqual(0);
  expect(seen.right).toBeLessThanOrEqual(width);
  expect(seen.page, "sideways scroll").toBeLessThanOrEqual(width);
  await expect(picker(page)).toContainText(label);
}

async function choose(page: Page, state: string) {
  await picker(page).click();
  const option = page.getByRole("option", { name: `(${state})` });
  expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await option.click();
}

/** At the end of the page the card's last control is clear of the bottom bar. */
const lastControlIsClear = (page: Page, card: string) =>
  page.getByRole("region", { name: card }).getByRole("button").last().evaluate((el) => {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    const box = el.getBoundingClientRect();
    return [box.top + 2, box.bottom - 2].every((y) => el.contains(document.elementFromPoint(box.left + box.width / 2, y)));
  });

const LABELS = {
  locked: "Aug 27 – Sep 9, 2026 (locked)",
  exported: "Aug 13 – Aug 26, 2026 (exported)",
  open: "Sep 10 – Sep 23, 2026 (open)",
};

for (const width of [320, 360, 390]) {
  test(`Timecards names the whole pay period and its state, and shows who changed a punch, at ${width}px`, async ({ page }) => {
    await openHub(page, width, "Timecards");
    for (const [state, label] of Object.entries(LABELS)) {
      await choose(page, state);
      await expectReadsWhole(page, label, width);
    }

    await page.getByRole("combobox", { name: /Staff/ }).click();
    await page.getByRole("option", { name: /Alex Morgan/ }).click();
    const punches = page.getByLabel("Punches", { exact: true });
    const row = (text: string) => punches.getByRole("listitem").filter({ hasText: text });
    await expect(punches.getByRole("listitem")).toHaveCount(4);
    await expect(row("Clock in · Sep 10 · 7:00 AM")).toContainText("Edited Sep 11 · 9:15 AM by Sarah Mitchell");
    await expect(row("Clock out · Sep 10 · 3:30 PM")).toContainText("Added by Sarah Mitchell");
    await expect(row("Clock in · Sep 11 · 7:00 AM")).not.toContainText(/Edited|Added/);
    await expect(page.getByRole("region", { name: "Timecard review" })).toContainText("16.50h total");

    for (const item of await punches.getByRole("listitem").all()) {
      const { inside, button } = await item.evaluate((el) => {
        const card = el.getBoundingClientRect();
        const parts = [...el.querySelectorAll(".hub-item-title, .hub-item-sub, button")];
        const boxes = parts.map((part) => part.getBoundingClientRect());
        return {
          button: el.querySelector("button")!.getBoundingClientRect().height,
          inside: parts.every((part) => part.scrollWidth <= part.clientWidth || getComputedStyle(part).display === "inline")
            && boxes.every((b, i) => b.left >= card.left && b.right <= card.right
              && boxes.every((o, j) => i === j || b.right <= o.left + 1 || o.right <= b.left + 1 || b.bottom <= o.top + 1 || o.bottom <= b.top + 1)),
        };
      });
      expect(inside, "a punch row's words and button stay in its card, apart").toBe(true);
      expect(button).toBeGreaterThanOrEqual(48);
    }
    expect(await lastControlIsClear(page, "Timecard review"), "the last control is clear of the bottom bar").toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/phone-timecards-${width}.png`, fullPage: true });
  });

  test(`My Timecard names the whole pay period, and the edit under its punch, at ${width}px`, async ({ page }) => {
    await openHub(page, width, "My Timecard");
    for (const [state, label] of Object.entries(LABELS)) {
      await choose(page, state);
      await expectReadsWhole(page, label, width);
    }
    await expect(page.getByRole("region", { name: "My timecard" }).getByRole("row").filter({ hasText: "7:00 AM" }).first())
      .toContainText("Edited Sep 11, 2026 · 9:15 AM by Sarah Mitchell");
    expect(await lastControlIsClear(page, "My timecard"), "the last control is clear of the bottom bar").toBe(true);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/phone-my-timecard-${width}.png`, fullPage: true });
  });

  test(`Payroll warns about days no pay period covers, and a period for them clears it, at ${width}px`, async ({ page }) => {
    // Aug 27 – Sep 9 is missing: the longest text the warning carries here.
    await openHub(page, width, "Payroll", PERIODS.filter((p) => p.id !== "pp-locked"));
    const payroll = page.getByRole("region", { name: "Payroll", exact: true });
    const gap = payroll.getByTestId("payroll-gap");
    await expect(gap).toHaveCount(1);
    await expect(gap).toHaveText(
      "No pay period covers Aug 27 – Sep 9, 2026. Hours worked then are not on a timecard. If anyone worked, create a period for those days.",
    );
    const row = payroll.locator(".payroll-period").filter({ has: page.getByTestId("payroll-gap") });
    await expect(row).toContainText("Sep 10, 2026");

    const seen = await gap.evaluate((el) => {
      const card = el.closest("li")!.getBoundingClientRect(), box = el.getBoundingClientRect();
      const words = document.createRange();
      words.selectNodeContents(el);
      const text = words.getBoundingClientRect();
      return {
        inCard: box.left >= card.left && box.right <= card.right && box.bottom <= card.bottom,
        whole: text.left >= box.left && text.right <= box.right && text.bottom <= box.bottom,
        apart: [...el.parentElement!.children].every((o) => {
          const b = o.getBoundingClientRect();
          return o === el || b.bottom <= box.top + 1 || box.bottom <= b.top + 1;
        }),
        page: document.documentElement.scrollWidth,
      };
    });
    expect(seen).toMatchObject({ inCard: true, whole: true, apart: true });
    expect(seen.page, "sideways scroll").toBeLessThanOrEqual(width);
    await gap.evaluate((el) => el.closest("li")!.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/phone-payroll-gap-${width}.png` });

    // A gap never blocks: the missing period is created, and the warning goes.
    await payroll.getByLabel("Starts on").fill("2026-08-27");
    await payroll.getByLabel("Ends on").fill("2026-09-09");
    await payroll.getByRole("button", { name: "Create period" }).click();
    await expect(payroll.locator(".payroll-period")).toHaveCount(3);
    await expect(gap).toHaveCount(0);
  });
}
