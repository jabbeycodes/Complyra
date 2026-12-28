import { test, expect, type Page } from "./fixtures";

// Founder (2026-12-22): "that metrics meter need to be branded well". Every
// compliance ring is the shared MeterRing: same colours, a figure that
// matches the text beside it, and a mini ring that stays mini on a phone.
test.setTimeout(120_000);

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function pickCedar(page: Page) {
  const cedarHome = page.getByRole("button", { name: /Cedar House/ }).first();
  const home = page.getByRole("heading", { name: "Today at Cedar House" });
  await cedarHome.or(home).first().waitFor();
  if (!(await home.isVisible())) await cedarHome.click();
  await home.waitFor();
}

const BRAND = [
  "rgb(47, 70, 48)", // deep Moss: in place
  "rgb(111, 129, 92)", // Sage: waiting for review
  "rgb(196, 156, 96)", // amber: due soon
  "rgb(139, 94, 60)", // Clay: overdue or missing
  "rgb(214, 198, 168)", // Rule tint: later
];

async function expectBrandRings(page: Page, scope: string) {
  const strokes = await page
    .locator(`${scope} .meter-ring-arc`)
    .evaluateAll((arcs) => arcs.map((arc) => getComputedStyle(arc).stroke));
  expect(strokes.length, `${scope} draws rings`).toBeGreaterThan(0);
  for (const stroke of strokes) expect(BRAND).toContain(stroke);
}

test("desktop: house rings, score cards and audit readiness share the brand ring", async ({ page }) => {
  await signIn(page);
  const cedar = page.locator(".house-compliance-card", { hasText: "Cedar House" });
  await expect(cedar.locator(".meter-ring")).toBeVisible({ timeout: 30_000 });
  await expectBrandRings(page, ".house-compliance");
  await expect(cedar.locator(".status-mix-total")).toHaveText(
    (await cedar.locator(".house-compliance-score strong").textContent())!,
  );
  await page.goto("/#/dashboard");
  await expect(page.locator(".score-card .status-mix-total")).toHaveCount(3, { timeout: 30_000 });
  await expectBrandRings(page, ".score-card");
  await page.goto("/#/audit-me");
  const agency = page.getByRole("figure", { name: /^Agency score \d+ of 100 status mix/ });
  await expect(agency).toBeVisible({ timeout: 30_000 });
  await expect(agency.locator(".status-mix-legend li")).toHaveCount(3);
  await expectBrandRings(page, ".cc-wrap");
});

test("phone: home rings show the score, and a mini ring stays mini", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await pickCedar(page);
  const house = page.locator(".msh-band-house", { hasText: "Cedar House" });
  await expect(house.locator(".status-mix-total")).toHaveText(
    (await house.locator(".msh-band-house-score strong").textContent())!,
  );
  await expectBrandRings(page, ".msh-band");
  // A page opened from the phone keeps the strip's ring at 76px, not 180px.
  await page.goto("/#/sites");
  await expect(page.locator(".topbar")).toBeVisible();
  await page.goto("/#/overview");
  const strip = page.locator(".personal-strip .meter-ring");
  await expect(strip).toBeVisible({ timeout: 30_000 });
  expect((await strip.boundingBox())!.width).toBeLessThanOrEqual(80);
});

test("house page and QA audit rings carry the same score as the text beside them", async ({ page }) => {
  await signIn(page);
  const sidebar = page.locator(".sidebar");
  await sidebar.getByRole("button", { name: "Sites & programs", exact: true }).click();
  await page.locator(".location-card", { hasText: "Cedar" }).first().click();
  await expect(page.locator(".site-hero .status-mix-total")).toHaveText(
    (await page.locator(".site-hero-score strong").textContent())!,
  );
  await expectBrandRings(page, ".site-hero");
  await sidebar.getByRole("button", { name: "QA Review", exact: true }).click();
  await page.locator(".qa-list button", { hasText: "Cedar House" }).first().click();
  const summary = page.locator(".qa-score-summary");
  await expect(summary.locator(".status-mix-total")).toHaveText(/^\d+%$/, { timeout: 30_000 });
  await expect(summary.locator(".status-mix-total")).toHaveText(
    (await summary.locator(":scope > div strong").first().textContent())!,
  );
  await expectBrandRings(page, ".qa-score-summary");
});

test("phone: the New Hire Binder opens on its ring", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await pickCedar(page);
  await page.getByRole("button", { name: /My Hub/ }).first().click();
  const back = page.getByRole("button", { name: "‹ My Hub" });
  if (await back.isVisible()) await back.click();
  await page.getByRole("button", { name: /New Hire Binder/ }).first().click();
  const ring = page.locator(".binder-donut");
  await expect(ring).toBeVisible({ timeout: 30_000 });
  await expect(ring.locator(".status-mix-legend li")).not.toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
