import { test, expect, type Page } from "./fixtures";

/**
 * Documents leg, 2026-12-31: the chart's Documents card and the Intake form sat
 * in a narrow left column on a desktop, with the rest of the page empty.
 */
async function signIn(page: Page, view: "desktop" | "mobile") {
  await page.addInitScript((mode) => localStorage.setItem("complyrer.viewMode", mode), view);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Username")).toHaveCount(0);
}

const go = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/** Empty space at the right-hand end of each row of chart cards, in px. */
const gapsInRows = (page: Page) => page.evaluate(() => {
  const grid = document.querySelector(".chart-grid")!;
  const rows = new Map<number, number>();
  for (const card of grid.children) {
    const box = card.getBoundingClientRect();
    if (box.height) rows.set(Math.round(box.top), Math.max(rows.get(Math.round(box.top)) ?? 0, box.right));
  }
  return [...rows.values()].map((right) => Math.round(grid.getBoundingClientRect().right - right));
});

// Each chart has a different number of cards, so a different card ends up last.
const CHARTS = ["00000000-0000-4000-8000-000000000102", "00000000-0000-4000-8000-000000000104"];

for (const width of [1280, 1440, 1920]) {
  for (const id of CHARTS) {
    test(`every row of the chart, Documents included, fills the page (${width}px, person ${id.slice(-3)})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1050 });
      await signIn(page, "desktop");
      await go(page, `#/plans/${id}`);
      await expect(page.locator("#chart-documents")).toBeVisible();
      await expect.poll(async () => Math.max(...await gapsInRows(page))).toBeLessThanOrEqual(1);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });
  }

  test(`the Intake form is as wide as the drafts above it (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1050 });
    await signIn(page, "desktop");
    await go(page, "#/intake");
    const form = page.locator(".intake-panel");
    await expect(form).toBeVisible();
    const drafts = await page.locator(".intake-drafts").boundingBox();
    expect((await form.boundingBox())!.width).toBeCloseTo(drafts!.width, 0);
    // The extra width holds fields side by side, in reading order; it does not stretch one field across the page.
    const box = async (label: string) => (await form.getByLabel(label, { exact: true }).boundingBox())!;
    const [name, phone, relationship] = [await box("Guardian name"), await box("Guardian phone"), await box("Guardian relationship (optional)")];
    expect(Math.abs(name.y - phone.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(phone.y - relationship.y)).toBeLessThanOrEqual(1);
    expect(name.x).toBeLessThan(phone.x);
    expect(phone.x).toBeLessThan(relationship.x);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

for (const width of [320, 390]) {
  test(`on a phone the Intake form stays one column (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page, "mobile");
    await go(page, "#/intake");
    const form = page.locator(".intake-panel");
    await expect(form).toBeVisible();
    const legal = (await form.getByLabel("Legal name").boundingBox())!;
    const relationship = (await form.getByLabel("Guardian relationship (optional)").boundingBox())!;
    expect(relationship.x).toBeCloseTo(legal.x, 0);
    expect(relationship.width).toBeCloseTo(legal.width, 0);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });

  test(`on a phone the chart's Documents card fits, with full-size buttons (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page, "mobile");
    await go(page, `#/plans/${CHARTS[1]}`);
    const docs = page.locator("#chart-documents");
    await expect(docs).toBeVisible();
    expect(Math.max(...await gapsInRows(page))).toBeLessThanOrEqual(1);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    for (const button of await docs.getByRole("button").all()) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }
  });
}
