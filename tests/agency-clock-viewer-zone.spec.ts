import { test, expect, homePickerShown, openHubSection, type Page } from "./fixtures";

/**
 * T1 / T113: a manager whose phone is on Eastern time reads the house's clock.
 * It is 8:15 PM Central on Sat Sep 12, already Sep 13 in UTC. Punches from
 * the two evenings must keep their Central day and time, and typing a time
 * means house time.
 */
test.setTimeout(90_000);
test.use({ timezoneId: "America/New_York", locale: "en-US" });

const AGENCY = "00000000-0000-4000-8000-000000000001";
const CEDAR = "00000000-0000-4000-8000-000000000011";
const SARAH = "00000000-0000-4000-8000-000000000201";
const ALEX = "00000000-0000-4000-8000-000000000203";

const punch = (id: string, kind: "in" | "out", at: string) => ({
  id, agencyId: AGENCY, siteId: CEDAR, staffId: ALEX, kind, punchedAt: new Date(at).toISOString(),
  source: "web", note: null, shiftId: null, createdBy: ALEX, editedAt: null, editedBy: null,
});
const PUNCHES = [
  punch("fri-in", "in", "2026-09-11T19:00:00-05:00"),
  punch("fri-out", "out", "2026-09-11T22:30:00-05:00"),
  punch("sat-in", "in", "2026-09-12T19:05:00-05:00"),
];

async function signIn(page: Page, width: number, view: "mobile" | "desktop") {
  await page.setViewportSize({ width, height: 740 });
  await page.clock.setFixedTime(new Date("2026-09-12T20:15:00-05:00"));
  await page.addInitScript(({ agency, sarah, punches, mode }) => {
    localStorage.setItem("complyrer.viewMode", mode);
    if (localStorage.getItem("complyrer.hr.v1")) return;
    localStorage.setItem("complyrer.hr.v1", JSON.stringify({ [agency]: { [sarah]: {
      shifts: [], punches,
      periods: [{ id: "pp", agencyId: agency, startsOn: "2026-09-10", endsOn: "2026-09-23", status: "open", lockedBy: null, lockedAt: null }],
      corrections: [], approvals: [], documents: [], acks: [], timeOff: [], timeOffEvents: [], requirements: [], patterns: [],
      policies: [], ledger: [], overtimeRules: null, swaps: [], kioskTokens: [], credentials: [], missedReports: [],
      punchRules: null, remoteGrants: [], staffingSeeded: true, demoHubSeeded: true, demoAccountabilitySeeded: true,
      demoReadinessSeeded: true, demoBinderSeeded: true, demoPerformanceSeeded: true,
    } } }));
  }, { agency: AGENCY, sarah: SARAH, punches: PUNCHES, mode: view });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toBeHidden({ timeout: 30_000 });
}

const noSidewaysScroll = async (page: Page, width: number) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

for (const width of [320, 360, 390]) {
  test(`evening punches keep the house's day and time for an Eastern viewer at ${width}px`, async ({ page }) => {
    await signIn(page, width, "mobile");
    if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
    await page.getByRole("button", { name: /My Hub/ }).first().click();
    const toHubHome = page.getByRole("button", { name: "‹ My Hub" });
    const fullHub = page.getByRole("button", { name: /Full Employee Hub/ });
    await toHubHome.or(fullHub).first().waitFor();
    if (await toHubHome.isVisible()) await toHubHome.click();
    await fullHub.click();
    await openHubSection(page, "Timecards");
    await page.getByRole("combobox", { name: /Staff/ }).click();
    await page.getByRole("option", { name: /Alex Morgan/ }).click();
    const punches = page.getByLabel("Punches", { exact: true });
    for (const words of ["Clock in · Sep 11 · 7:00 PM", "Clock out · Sep 11 · 10:30 PM", "Clock in · Sep 12 · 7:05 PM"]) {
      await expect(punches.getByRole("listitem").filter({ hasText: words })).toHaveCount(1);
    }
    await expect(page.getByRole("region", { name: "Timecard review" })).toContainText("3.50h total");
    await noSidewaysScroll(page, width);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/agency-clock-timecards-${width}.png`, fullPage: true });

    // Editing opens on the house's time, not the phone's.
    await punches.getByRole("listitem").filter({ hasText: "Clock in · Sep 11" }).getByRole("button").click();
    await expect(page.locator('input[type="datetime-local"]').first()).toHaveValue("2026-09-11T19:00");
    await noSidewaysScroll(page, width);
  });

  test(`the Activity log names the house's clock, whole, at ${width}px`, async ({ page }) => {
    await signIn(page, width, "desktop");
    await page.evaluate(() => void (location.hash = "#/activity"));
    const times = page.locator(".timeline-row time");
    await expect(times.first()).toBeVisible({ timeout: 30_000 });
    for (const time of await times.all()) {
      const iso = (await time.getAttribute("datetime"))!;
      const at = new Date(iso);
      const part = (o: Intl.DateTimeFormatOptions) => at.toLocaleString("en-US", { timeZone: "America/Chicago", ...o }).replaceAll("\u202f", " ");
      await expect(time).toHaveText(`${part({ month: "short", day: "numeric" })}, ${part({ hour: "numeric", minute: "2-digit" })} Central`);
      const box = (await time.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    await noSidewaysScroll(page, width);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/agency-clock-activity-${width}.png`, fullPage: true });
  });
}
