// Real clock: the fixtures' fake clock hides the browser's navigation entries,
// and Back, Forward and reload are part of what this file is about.
import { test, expect, type Page } from "@playwright/test";

/**
 * An event report read on the phone's own Event Reports screen (More, or Quick
 * log) had no way to the person's chart. Only the full report page did (T777).
 */
test.setTimeout(120_000);
test.use({ viewport: { width: 390, height: 844 } });

const CARD = "#chart-admission-owner";
const detail = (page: Page) => page.getByRole("region", { name: "Report detail" });
const chartLink = (page: Page) => detail(page).getByRole("link", { name: /^Open chart: / });
const rows = (page: Page) => page.locator(".msh-main .msh-list .msh-row");

async function signIn(page: Page, address: string, username: string, home?: RegExp) {
  await page.goto(address);
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".msh-main")).toBeVisible({ timeout: 60_000 });
  if (home) await page.locator(".msh-main").getByRole("button", { name: home }).first().click();
}

async function openReport(page: Page, name: string) {
  await rows(page).filter({ hasText: name }).click();
  await expect(detail(page).getByRole("heading", { name })).toBeVisible();
  await expect(chartLink(page)).toBeVisible();
}

async function chartAndBack(page: Page, report: string, person: string, here: RegExp) {
  await chartLink(page).scrollIntoViewIfNeeded();
  const left = await page.evaluate(() => window.scrollY);
  await chartLink(page).click();
  await expect(page).toHaveURL(new RegExp(`#/plans/[^#]+${CARD}$`));
  await expect(page.getByRole("heading", { name: person }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(CARD)).toBeInViewport({ timeout: 20_000 });

  await page.goBack();
  await expect(page).toHaveURL(here);
  await expect(detail(page).getByRole("heading", { name: report })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(left);
  await page.goForward();
  await expect(page.locator(CARD)).toBeAttached({ timeout: 20_000 });
  await page.goBack();
  await expect(detail(page).getByRole("heading", { name: report })).toBeVisible();
}

test("Event Reports: a report opens the person's chart at its section, and Back and reload return to that report", async ({ page }) => {
  await signIn(page, "/#/event-reports", "sarah.mitchell", /Willow House/);
  await openReport(page, "Medication issue — Reese Lang");
  await chartAndBack(page, "Medication issue — Reese Lang", "Reese Lang", /#\/event-reports$/);
  await page.reload();
  await expect(detail(page).getByRole("heading", { name: "Medication issue — Reese Lang" })).toBeVisible();
  // Closed by a second tap, it stays closed.
  await rows(page).filter({ hasText: "Medication issue — Reese Lang" }).click();
  await expect(detail(page)).toHaveCount(0);
  await page.reload();
  await expect(rows(page).first()).toBeVisible();
  await expect(detail(page)).toHaveCount(0);
});

test("Quick log: Back from the chart returns to the open report, and ‹ Quick log leaves it", async ({ page }) => {
  await signIn(page, "/#/quick-log", "sarah.mitchell", /Willow House/);
  const incident = page.getByRole("button", { name: /^Incident report/ });
  await incident.click();
  await openReport(page, "Illness — Harper Soto");
  await chartAndBack(page, "Illness — Harper Soto", "Harper Soto", /#\/quick-log$/);
  await page.getByRole("button", { name: "‹ Quick log" }).click();
  await incident.click();
  await expect(rows(page).first()).toBeVisible();
  await expect(detail(page)).toHaveCount(0);
});

test("a direct care seat's link opens the chart at its top: that chart has no owner card", async ({ page }) => {
  await signIn(page, "/#/event-reports", "casey.adams");
  await openReport(page, "Medication issue — Reese Lang");
  await chartLink(page).click();
  await expect(page).toHaveURL(/#\/plans\/[^#]+$/);
  await expect(page.getByRole("heading", { name: "Reese Lang" }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(CARD)).toHaveCount(0);
});

for (const width of [320, 360, 390]) {
  test(`the link fits a ${width}px phone, a finger's size and clear of the bars`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 640 });
    await signIn(page, "/#/event-reports", "sarah.mitchell", /Willow House/);
    await openReport(page, "Medication issue — Reese Lang");
    // The longest name a chart might carry, in place of this one.
    for (const name of [null, "Maximiliana Featherstonehaugh-Worthington"]) {
      if (name) await chartLink(page).evaluate((el, text) => { el.textContent = `Open chart: ${text}`; }, name);
      await chartLink(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
      const link = (await chartLink(page).boundingBox())!;
      const title = (await detail(page).getByRole("heading").first().boundingBox())!;
      const facts = (await detail(page).locator(".msh-facts").boundingBox())!;
      const bar = (await page.getByRole("navigation", { name: "Mobile" }).boundingBox())!;
      expect(link.height).toBeGreaterThanOrEqual(48);
      expect(link.x).toBeGreaterThanOrEqual(0);
      expect(link.x + link.width).toBeLessThanOrEqual(width);
      expect(link.y).toBeGreaterThanOrEqual(title.y + title.height);
      expect(link.y + link.height).toBeLessThanOrEqual(facts.y);
      expect(link.y + link.height).toBeLessThanOrEqual(bar.y);
      expect(await chartLink(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: info.outputPath(`link-${width}${name ? "-long" : ""}.png`) });
    }
  });
}
