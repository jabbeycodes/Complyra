import { test, expect, type Page } from "./fixtures";

/**
 * T263 retest FAIL (2026-12-13): a candidate's cover-sheet signing link
 * (#/cover-sheet/<64 hex>) opened onto the staff Sign in form and the URL
 * was rewritten to #/overview, so the open never reached the database and
 * HR's view stayed on "not opened yet".
 *
 * Root cause: the app router's exemption list for account-free pages
 * (isStandaloneHash in src/navigation/routes.ts) did not name the
 * cover-sheet hash. When the link arrived while the app shell was already
 * mounted (pasted into a tab showing Sign in, hash navigation from the
 * root), the router treated it as a mistyped address and replaced it with
 * #/overview before the public-route switch in main.tsx could read it; a
 * reload then reloaded #/overview.
 *
 * These cases pin the shell level, where it failed. The e2e build runs in
 * demo mode (no Supabase), so the public page's own refusal ("The cover
 * sheet is unavailable.") is what a valid-shape link shows here; what
 * matters is that the candidate page owns the screen, the address is kept,
 * and no staff sign-in or app shell renders.
 */
test.setTimeout(120_000);

const TOKEN = "c0ffee".repeat(10) + "abcd"; // 64 lowercase hex
const LINK = `#/cover-sheet/${TOKEN}`;

const coverHeading = (page: Page) =>
  page.getByRole("heading", { name: "Applicant cover sheet & background authorization" });
const signInButton = (page: Page) => page.getByRole("button", { name: "Sign in" });

async function expectCandidatePage(page: Page) {
  await expect(coverHeading(page)).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(new RegExp(`#/cover-sheet/${TOKEN}$`));
  await expect(signInButton(page)).toHaveCount(0);
  await expect(page.locator(".topbar")).toHaveCount(0);
  await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
}

test("signed out: opening the link in a fresh tab shows the candidate page", async ({ page }) => {
  await page.goto(`/${LINK}`);
  await expectCandidatePage(page);
});

test("signed out: the link pasted into a tab already on Sign in shows the candidate page, and survives reload", async ({ page }) => {
  await page.goto("/");
  await expect(signInButton(page)).toBeVisible({ timeout: 30_000 });
  // Same-document navigation: what pasting the link into this tab, or
  // following it from the root, does. This is the path the retest failed.
  await page.evaluate((hash) => { window.location.hash = hash; }, LINK);
  await expectCandidatePage(page);
  await page.reload();
  await expectCandidatePage(page);
});

test("signed in: the link shows the candidate view the token grants, not the staff app", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("tanya.brooks");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await signInButton(page).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  await page.evaluate((hash) => { window.location.hash = hash; }, LINK);
  await expectCandidatePage(page);
  // Leaving the link returns to the HR seat's own app, still signed in.
  await page.evaluate(() => { window.location.hash = "#/hub"; });
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".hub-page")).toBeVisible({ timeout: 30_000 });
});

for (const [label, hash] of [
  ["short token", "#/cover-sheet/abc123"],
  ["uppercase token", `#/cover-sheet/${TOKEN.toUpperCase()}`],
  ["no token", "#/cover-sheet/"],
  ["extra path", `#/cover-sheet/${TOKEN}/edit`],
] as const) {
  test(`a malformed link (${label}) is not a public page: it lands on Sign in`, async ({ page }) => {
    await page.goto(`/${hash}`);
    await expect(signInButton(page)).toBeVisible({ timeout: 30_000 });
    await expect(coverHeading(page)).toHaveCount(0);
  });
}

test("the auth wall holds: a private route signed out still lands on Sign in", async ({ page }) => {
  await page.goto("/#/hub");
  await expect(signInButton(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".topbar")).toHaveCount(0);
  await expect(page.locator(".hub-page")).toHaveCount(0);
  // And leaving a candidate page for a private route goes back behind it.
  await page.goto(`/${LINK}`);
  await expectCandidatePage(page);
  await page.evaluate(() => { window.location.hash = "#/hub"; });
  await expect(signInButton(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".hub-page")).toHaveCount(0);
});
