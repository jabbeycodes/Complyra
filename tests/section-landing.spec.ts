import { test, expect, type Page } from "./fixtures";

/**
 * A link to one section of a chart kept missing it on a phone. The browser
 * announces a followed link the way it announces Back, so the page was held at
 * its top; and the chart scrolled once, before the cards above had loaded.
 */
const CARD = "#chart-admission-owner";

async function openFromReport(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Select your home").or(page.locator(".topbar, .msh-header")).first()).toBeVisible({ timeout: 30_000 });
  await page.goto("/#/event-reports/ger-showcase-harper-illness");
  // As in a browser without scroll anchoring: nothing makes up for rows added above.
  await page.addStyleTag({ content: "* { overflow-anchor: none !important; }" });
  await page.locator(".ger-detail").getByRole("link", { name: "Open chart: Harper Soto" }).click();
  await expect(page.locator(CARD)).toBeInViewport({ timeout: 20_000 });
}

/** A card above the section that finishes loading late. */
const lateCard = (page: Page) =>
  page.evaluate(async (card) => {
    const late = document.createElement("div");
    late.style.height = "3000px";
    document.querySelector(card)!.before(late);
    // Two frames: the page has been laid out and its size reported.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  }, CARD);

test("phone: a section opened from a link stays in view while cards above it load", async ({ page }) => {
  await openFromReport(page);
  await lateCard(page);
  await expect(page.locator(CARD)).toBeInViewport();
  await lateCard(page);
  await expect(page.locator(CARD)).toBeInViewport();
});

test("phone: once the person scrolls, late cards no longer move the page, and Back and Forward keep both places", async ({ page }) => {
  await openFromReport(page);
  await page.mouse.move(200, 500);
  const landed = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, -600);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(landed - 500);
  await expect.poll(() => page.evaluate(() => new Promise((done) => {
    const from = window.scrollY;
    setTimeout(() => done(window.scrollY - from), 100);
  }))).toBe(0);
  const left = await page.evaluate(() => window.scrollY);
  await lateCard(page);
  expect(await page.evaluate(() => window.scrollY)).toBe(left);

  await page.goBack();
  await expect(page.locator(".ger-detail")).toBeVisible();
  await page.goForward();
  await expect(page.locator(CARD)).toBeAttached();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(left);
});

test("phone: landing on a section, and again as cards load above it, leaves the navigation open; a scroll folds it", async ({ page }) => {
  await openFromReport(page);
  const nav = page.getByRole("navigation", { name: "Mobile" });
  const folded = page.getByRole("button", { name: "Show navigation" });
  for (let late = 0; late < 2; late += 1) {
    const before = await page.evaluate(() => window.scrollY);
    await lateCard(page);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 2000);
    // Two frames: the navigation has read the move.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(folded).toHaveCount(0);
    await expect(nav).toBeVisible();
  }
  // A card loading below resizes the page without moving it, so the very next
  // scroll is still the reader's.
  await page.evaluate(async (card) => {
    const below = document.createElement("div");
    below.style.height = "3000px";
    document.querySelector(card)!.after(below);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  }, CARD);
  await page.mouse.move(200, 500);
  await page.mouse.wheel(0, 300);
  await expect(folded).toBeVisible();
  await expect(nav).toHaveCount(0);
  await page.mouse.wheel(0, -200);
  await expect(nav).toBeVisible();
});
