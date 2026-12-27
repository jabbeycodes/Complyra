// Real clock: the fixtures' fake clock hides the browser's navigation entries,
// and Back, Forward and reload are part of what this file is about.
import { test, expect, type Page } from "@playwright/test";

/**
 * A shift note opened from the home's entries on the phone (ISP Data, or Quick
 * log's Shift notes) named the person but had no way to the chart, and Back
 * from anywhere lost the note. Event reports got both first
 * (phone-report-chart-link.spec.ts).
 */
test.setTimeout(120_000);
test.use({ viewport: { width: 390, height: 844 } });

const SECTION = "#chart-shift-notes";
const PERSON = "Reese Lang";
const main = (page: Page) => page.locator(".msh-main");
const chartLink = (page: Page) => main(page).getByRole("link", { name: /^Open chart: / });
const openNote = (page: Page) => main(page).locator(".msh-read");
const rows = (page: Page) => main(page).locator(".msh-day-group .msh-row");

async function signIn(page: Page, address: string, username: string, home?: RegExp) {
  await page.goto(address);
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(main(page)).toBeVisible({ timeout: 60_000 });
  if (home) await main(page).getByRole("button", { name: home }).first().click();
}

async function openFirstNote(page: Page) {
  await main(page).getByRole("button", { name: /^All entries at / }).click();
  await rows(page).filter({ hasText: PERSON }).first().click();
  await expect(openNote(page)).toContainText(PERSON);
  await expect(chartLink(page)).toHaveText(`Open chart: ${PERSON}`);
}

async function chartAndBack(page: Page, here: RegExp) {
  const read = await openNote(page).innerText();
  await chartLink(page).click();
  await expect(page).toHaveURL(new RegExp(`#/plans/[^#]+${SECTION}$`));
  await expect(page.getByRole("heading", { name: PERSON }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(SECTION)).toBeInViewport({ timeout: 20_000 });

  await page.goBack();
  await expect(page).toHaveURL(here);
  await expect(openNote(page)).toHaveText(read, { useInnerText: true });
  await page.goForward();
  await expect(page.locator(SECTION)).toBeInViewport({ timeout: 20_000 });
  await page.goBack();
  await expect(openNote(page)).toHaveText(read, { useInnerText: true });
  await page.reload();
  await expect(openNote(page)).toHaveText(read, { useInnerText: true });
  await expect(chartLink(page)).toBeVisible();
}

test("ISP Data: a note opens the person's chart at its shift notes, and Back, Forward and reload return to that note", async ({ page }) => {
  await signIn(page, "/#/isp-data", "sarah.mitchell", /Willow House/);
  await openFirstNote(page);
  await chartAndBack(page, /#\/isp-data$/);
  // Closed, it stays closed.
  await main(page).getByRole("button", { name: "‹ All entries" }).click();
  await expect(rows(page).first()).toBeVisible();
  await page.reload();
  await expect(main(page).getByRole("button", { name: /^All entries at / })).toBeVisible();
  await expect(openNote(page)).toHaveCount(0);
});

test("Quick log: Back from the chart returns to the open note", async ({ page }) => {
  await signIn(page, "/#/quick-log", "sarah.mitchell", /Willow House/);
  await main(page).getByRole("button", { name: /^Shift note/ }).click();
  await openFirstNote(page);
  await chartAndBack(page, /#\/quick-log$/);
  await main(page).getByRole("button", { name: "‹ All entries" }).click();
  await main(page).getByRole("button", { name: "‹ ISP Data" }).click();
  await main(page).getByRole("button", { name: "‹ Quick log" }).click();
  await expect(main(page).getByRole("button", { name: /^Incident report/ })).toBeVisible();
});

test("ISP Data tapped again in More starts at its first screen, not at the last note", async ({ page }) => {
  await signIn(page, "/#/isp-data", "sarah.mitchell", /Willow House/);
  await openFirstNote(page);
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /More/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /ISP Data/ }).click();
  await expect(main(page).getByRole("button", { name: /^All entries at / })).toBeVisible();
  await expect(openNote(page)).toHaveCount(0);
});

test("ISP Data opened from a note in Quick log starts fresh, and Back returns to that note", async ({ page }) => {
  await signIn(page, "/#/quick-log", "sarah.mitchell", /Willow House/);
  await main(page).getByRole("button", { name: /^Shift note/ }).click();
  await openFirstNote(page);
  const read = await openNote(page).innerText();
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /More/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /ISP Data/ }).click();
  await expect(page).toHaveURL(/#\/isp-data$/);
  await expect(main(page).getByRole("button", { name: /^All entries at / })).toBeVisible();
  await page.goBack();
  await expect(openNote(page)).toHaveText(read, { useInnerText: true });
});

test("a direct care seat gets to the chart's shift notes too", async ({ page }) => {
  await signIn(page, "/#/isp-data", "casey.adams");
  await openFirstNote(page);
  await chartAndBack(page, /#\/isp-data$/);
});

for (const width of [320, 360, 390]) {
  test(`the link fits a ${width}px phone, a finger's size and clear of the bars`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 640 });
    await signIn(page, "/#/isp-data", "sarah.mitchell", /Willow House/);
    await openFirstNote(page);
    await page.screenshot({ path: info.outputPath(`note-${width}-top.png`) });
    // The longest name a chart might carry, in place of this one.
    for (const name of [null, "Maximiliana Featherstonehaugh-Worthington"]) {
      if (name) await chartLink(page).evaluate((el, text) => { el.textContent = `Open chart: ${text}`; }, name);
      const link = (await chartLink(page).boundingBox())!;
      const back = (await main(page).getByRole("button", { name: "‹ All entries" }).boundingBox())!;
      const about = (await openNote(page).boundingBox())!;
      const bar = (await page.getByRole("navigation", { name: "Mobile" }).boundingBox())!;
      expect(link.height).toBeGreaterThanOrEqual(48);
      expect(link.x).toBeGreaterThanOrEqual(0);
      expect(link.x + link.width).toBeLessThanOrEqual(width);
      expect(link.y).toBeGreaterThanOrEqual(back.y + back.height);
      expect(link.y + link.height).toBeLessThanOrEqual(about.y);
      expect(link.y + link.height).toBeLessThanOrEqual(bar.y);
      expect(await chartLink(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: info.outputPath(`note-${width}${name ? "-long" : ""}.png`) });
    }
  });
}
