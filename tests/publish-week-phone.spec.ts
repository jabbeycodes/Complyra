import { test, expect, type Page } from "./fixtures";

/**
 * X7 (a): Publish week on a narrow screen. The Scheduling board's third
 * toolbar button ran past the edge of its card at 320px, the review dialog's
 * tick box sat on a line above its words, and "every shift on this week is
 * already published" stayed on screen after moving to a week with drafts.
 */
test.setTimeout(90_000);

const AGENCY = "00000000-0000-4000-8000-000000000001";
const CEDAR = "00000000-0000-4000-8000-000000000011";
const MANAGER = "00000000-0000-4000-8000-000000000201";
const DSP = "00000000-0000-4000-8000-000000000203";

const shift = (id: string, day: string, status: "published" | "scheduled") => ({
  id, agencyId: AGENCY, siteId: CEDAR, staffId: DSP, title: "Day shift", status, notes: null, createdBy: MANAGER,
  startsAt: `${day}T12:00:00.000Z`, endsAt: `${day}T20:00:00.000Z`,
});

/** This week (Sep 6 to 12) is published; next week holds one draft. */
async function signIn(page: Page, view: "desktop" | "phone") {
  await page.addInitScript(
    ({ agency, manager, shifts, view }) => {
      const empty = Object.fromEntries(
        ["punches", "corrections", "periods", "approvals", "documents", "acks", "timeOff", "timeOffEvents", "requirements",
          "patterns", "policies", "ledger", "swaps", "kioskTokens", "credentials", "missedReports", "remoteGrants"].map((key) => [key, []]),
      );
      const seeded = Object.fromEntries(
        ["staffing", "demoHub", "demoAccountability", "demoReadiness", "demoBinder", "demoPerformance"].map((key) => [`${key}Seeded`, true]),
      );
      localStorage.setItem("complyrer.hr.v1", JSON.stringify({
        [agency]: { [manager]: { ...empty, ...seeded, shifts, overtimeRules: null, punchRules: null } },
      }));
      if (view === "desktop") localStorage.setItem("complyrer.viewMode", "desktop");
    },
    { agency: AGENCY, manager: MANAGER, view, shifts: [shift("now", "2026-09-12", "published"), shift("draft", "2026-09-15", "scheduled")] },
  );
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(view === "desktop" ? ".topbar" : ".msh-main").first()).toBeVisible({ timeout: 30_000 });
}
const go = (page: Page, address: string) => page.evaluate((to) => void (location.hash = `#/${to}`), address);

for (const [width, height] of [[320, 568], [360, 640], [390, 844]] as const) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height } });

    test("the board's Publish week stays inside its card and reviews the drafts", async ({ page }) => {
      await signIn(page, "desktop");
      await go(page, "scheduling");
      const pick = page.locator(".coverage-pick-list button", { hasText: "Cedar" });
      const toolbar = page.locator(".coverage-toolbar");
      await expect(pick.or(toolbar).first()).toBeVisible({ timeout: 30_000 });
      if (await pick.isVisible()) await pick.click();
      const publish = page.getByRole("button", { name: "Publish week", exact: true });
      await expect(publish).toBeVisible();

      const edge = (await toolbar.boundingBox())!;
      for (const button of await page.locator(".coverage-bulk button").all()) {
        const box = (await button.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(edge.x + edge.width + 1);
        expect(box.height).toBeGreaterThanOrEqual(48);
        expect(box.width, "words on one line, not a circle").toBeGreaterThan(box.height * 1.5);
      }

      await publish.click();
      await expect(page.getByText(/Nothing to publish/)).toBeVisible();
      await toolbar.getByRole("button", { name: "Next week" }).click();
      await expect(page.getByText("Not published yet")).toBeVisible();
      await expect(page.getByText(/Nothing to publish/)).toHaveCount(0);

      // T808: the gaps are named beside the button and again in the review, inside the card.
      const warning = page.locator(".coverage-board .sched-uncovered");
      await expect(warning).toContainText(/Not covered: \d+ shifts/);
      await expect(publish).toHaveAccessibleDescription(/Not covered: \d+ shifts/);
      const said = (await warning.boundingBox())!;
      expect(said.x + said.width).toBeLessThanOrEqual(edge.x + edge.width + 1);

      await publish.click();
      await expect(page.getByRole("dialog").locator(".sched-uncovered")).toContainText(/Not covered: \d+ shifts/);
      const tick = page.getByRole("dialog").getByRole("checkbox").first();
      await expect(tick).toBeVisible();
      // Both boxes in one read: the dialog is still sliding in, and two reads
      // would compare the row in one frame with the tick box in a later one.
      const apart = await page.getByRole("dialog").locator(".sched-check").first().evaluate((row) => {
        const middle = (el: Element) => { const box = el.getBoundingClientRect(); return box.y + box.height / 2; };
        return Math.abs(middle(row.querySelector('input[type="checkbox"]')!) - middle(row));
      });
      expect(apart, "beside its words").toBeLessThan(4);
    });

    test("Team Schedule's answer about one week does not follow to the next", async ({ page }) => {
      await signIn(page, "phone");
      await go(page, "hub/team-schedule");
      const card = page.getByRole("region", { name: "Team schedule", exact: true });
      await card.getByRole("button", { name: "Publish week", exact: true }).click();
      await expect(card.getByText(/Nothing to publish/)).toBeVisible();
      await card.getByRole("button", { name: /^Next week/ }).click();
      await expect(card.getByRole("button", { name: "Review and publish 1 draft" })).toBeVisible();
      await expect(card.locator(".sched-uncovered")).toContainText(/Not covered: \d+ shifts across \d+ houses/);
      await expect(card.getByText(/Nothing to publish/)).toHaveCount(0);
      expect(await page.evaluate(() => document.scrollingElement!.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  });
}
