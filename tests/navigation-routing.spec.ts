import { test, expect, type Page } from "./fixtures";

/**
 * Navigation audit (2026-12-01): stable page addresses, real browser
 * history, deep-linkable charts and sites, and scope on pasted links.
 */
async function signIn(page: Page, username: string) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");
}

const sidebar = (page: Page, name: string) =>
  page.locator(".sidebar").getByRole("button", { name, exact: true });
const crumb = (page: Page) => page.locator(".breadcrumb strong");

test("sidebar pages get stable addresses and Back/Forward move between them", async ({ page }) => {
  await signIn(page, "sarah.mitchell");
  await sidebar(page, "Sites & programs").click();
  await expect(page).toHaveURL(/#\/sites$/);
  await sidebar(page, "Training").click();
  await expect(page).toHaveURL(/#\/training$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/sites$/);
  await expect(crumb(page)).toHaveText("Sites & programs");
  await page.goForward();
  await expect(crumb(page)).toHaveText("Training");
});

test("site → chart keeps the site as context, survives reload, and Back walks up", async ({ page }) => {
  await signIn(page, "james.wilson");
  await sidebar(page, "Sites & programs").click();
  await page.getByRole("button", { name: "Open site" }).first().click();
  await expect(page).toHaveURL(/#\/sites\/[^/]+$/);
  const siteName = (await page.getByRole("heading", { level: 1 }).textContent())!.trim();
  await expect(page.locator(".breadcrumb")).toContainText("Sites & programs");
  await page.getByRole("tab", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: /Open chart/ }).first().click();
  await expect(page).toHaveURL(/#\/plans\/[^/]+$/);
  await expect(page.getByRole("button", { name: `Back to ${siteName}` })).toBeVisible();
  await expect(page.locator(".breadcrumb")).toContainText(siteName);
  const person = (await crumb(page).textContent())!.trim();

  await page.reload();
  await expect(crumb(page)).toHaveText(person, { timeout: 20_000 });

  await page.goBack();
  await expect(crumb(page)).toHaveText(siteName);
});

test("a pasted chart link outside the user's homes lands on their Individuals list", async ({ page }) => {
  await signIn(page, "james.wilson");
  // Individual 101 lives at a home this house manager does not run.
  await page.goto("/#/plans/00000000-0000-4000-8000-000000000101");
  await expect(crumb(page)).toHaveText("Individuals", { timeout: 20_000 });
  await expect(page).toHaveURL(/#\/individuals$/);
});

test("a DSP's direct URL to a refused page lands on their home page", async ({ page }) => {
  await signIn(page, "alex.morgan");
  for (const hash of ["#/overview", "#/activity", "#Audit%20center", "#/roles"]) {
    await page.goto(`/${hash}`);
    await expect(crumb(page)).toHaveText("Individuals", { timeout: 20_000 });
    await expect(page).toHaveURL(/#\/individuals$/);
  }
});

test("old label bookmarks still open their page", async ({ page }) => {
  await signIn(page, "sarah.mitchell");
  await page.goto("/#Sites%20%26%20programs");
  await expect(crumb(page)).toHaveText("Sites & programs", { timeout: 20_000 });
});
