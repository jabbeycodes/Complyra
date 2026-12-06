import { test, expect, type Page } from "./fixtures";

// Layout pass, 2026-12-03: tables read as one block per row on a phone, the
// sidebar is a drawer on a tablet, and tab strips keep to one row.
async function signIn(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 });
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.locator("main").first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(800);
  await page.keyboard.press("Escape");
}
const open = async (page: Page, slug: string) => {
  await page.evaluate((hash) => { location.hash = hash; }, `#/${slug}`);
  await page.waitForTimeout(600);
};
const pageFits = async (page: Page) =>
  expect(await page.evaluate(() => document.scrollingElement!.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test("staff rows stack on a phone and nothing is cut off", async ({ page }) => {
  await signIn(page, 390);
  await open(page, "staff");
  const row = page.getByRole("row").filter({ hasText: "james.wilson" });
  await expect(row.getByRole("cell").nth(1)).toHaveAttribute("data-label", "Role and home");
  const box = (await row.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  // HR P0 (2026-12-05) added ONE stacked line to every staff row: the
  // Readiness verdict (READY / NOT READY + the first unmet requirement,
  // held to a single ellipsized line). A stacked labeled cell costs its
  // 28px minimum plus the 4px row gap, so the budget moves from 260 to
  // 290 (measured 241 → 273); a wrapping or multi-line cell still fails.
  expect(box.height).toBeLessThan(290);
  const access = page.getByRole("button", { name: "Manage access for James Wilson" });
  const link = (await access.boundingBox())!;
  expect(link.x + link.width).toBeLessThanOrEqual(390);
  const note = (await page.locator(".table-note").boundingBox())!;
  const card = (await page.locator("main .panel").first().boundingBox())!;
  expect(note.x - card.x).toBeGreaterThanOrEqual(12);
  await pageFits(page);
});

test("the tablet sidebar is a drawer and the page keeps its width", async ({ page }) => {
  await signIn(page, 768);
  await open(page, "requirements");
  await pageFits(page);
  expect((await page.locator("main").boundingBox())!.width).toBeGreaterThan(640);
  await page.locator(".mobile-menu").click();
  await expect(page.locator(".sidebar")).toHaveClass(/mobile-open/);
  await page.locator(".sidebar-close").click();
  await expect(page.locator(".sidebar")).not.toHaveClass(/mobile-open/);
});

test("hub tabs keep to one row with the selected tab in view", async ({ page }) => {
  await signIn(page, 390);
  await open(page, "hub");
  const strip = page.locator(".hub-tabs-wrap");
  expect((await strip.boundingBox())!.height).toBeLessThan(70);
  const tab = page.getByRole("tab", { name: "Payroll" });
  await tab.click();
  await expect(tab).toBeInViewport({ ratio: 1 });
  await page.getByRole("tab", { name: "Team Compliance" }).click();
  await page.waitForTimeout(500);
  await pageFits(page);
});
