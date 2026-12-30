import { test, expect, hubSection, openHubSection, type Page } from "./fixtures";
// Real clock for the phone-reload cases: the fixtures' fake clock hides the
// browser's navigation entries, which the app reads to tell a reload from a
// followed link (same reason as agency-logo-phone.spec.ts).
import { test as realClockTest } from "@playwright/test";

/**
 * T171 (partner QA, 2026-12-10): a full reload from #/hub dropped the
 * route, and one direct navigation to #/hub rendered Home instead.
 *
 * Two causes, both fixed:
 *  - the page state started at "Overview" and the visibility gate ran
 *    before the address was read, so a viewer who cannot open the
 *    Overview (a DSP) was redirected to their landing page on reload;
 *  - at phone width a reload was never read as a link (the shell used to
 *    keep the last page's address), so a reload of a page opened over the
 *    shell came back on the shell's Home.
 *
 * Same deep-link family as the chart/site reload test in
 * navigation-routing.spec.ts: the address is the source of truth.
 */
test.setTimeout(240_000);

async function signIn(page: Page, username: string, view: "desktop" | "auto") {
  if (view === "desktop") {
    await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  }
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

const hub = (page: Page) => page.locator(".hub-page");

for (const username of ["alex.morgan", "tanya.brooks"]) {
  test(`desktop: #/hub survives reload and direct navigation (${username === "alex.morgan" ? "DSP" : "HR"})`, async ({ page, context }) => {
    await signIn(page, username, "desktop");
    await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => { window.location.hash = "#/hub"; });
    await expect(hub(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "My Schedule" })).toBeVisible();

    await page.reload();
    await expect(hub(page)).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/#\/hub$/);
    await expect(page.getByRole("heading", { name: "My Schedule" })).toBeVisible();

    // A second tab opened straight on the address (same signed-in browser).
    const direct = await context.newPage();
    await direct.goto("/#/hub");
    await expect(hub(direct)).toBeVisible({ timeout: 30_000 });
    await expect(direct).toHaveURL(/#\/hub$/);
  });
}

realClockTest.describe("phone width", () => {
  realClockTest.use({ viewport: { width: 390, height: 844 } });

  realClockTest("a reload of #/hub opened over the shell comes back to the hub; the shell's own address reloads to the shell", async ({ page, context }) => {
    await signIn(page, "tanya.brooks", "auto");
    await expect(page.locator("main, .topbar").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    await page.evaluate(() => { window.location.hash = "#/hub"; });
    await expect(hub(page)).toBeVisible({ timeout: 30_000 });

    // Before the fix this reload landed on the shell's Home under #/hub.
    await page.reload();
    await expect(hub(page)).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/#\/hub$/);

    // Back to the shell: the address follows, so a reload stays there.
    await page.locator(".mobile-return-bar").click();
    await expect(hub(page)).toHaveCount(0);
    await expect(page).not.toHaveURL(/#\/hub$/);
    await page.reload();
    await page.waitForTimeout(2000);
    await expect(hub(page)).toHaveCount(0);

    // A direct navigation at phone width opens the hub, not Home.
    const direct = await context.newPage();
    await direct.goto("/#/hub");
    await expect(hub(direct)).toBeVisible({ timeout: 30_000 });
  });
});

/**
 * T171 follow-up (CI stabilisation lane, 2026-12-11): #453's first cut sent
 * the app to the landing page, and rewrote the address, whenever the layout
 * flipped to the phone shell. Playwright's full-page screenshot shrinks the
 * viewport for a moment, so the chart spec lost the open chart (Overview
 * under #/overview, 5/5 failures); a real desktop window resized narrow and
 * back lost it the same way. The page and its address must survive the flip
 * and a reload afterwards.
 */
test("desktop: an open chart survives the window going narrow and back, and a reload", async ({ page }) => {
  await signIn(page, "sarah.mitchell", "auto");
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  const title = page.locator(".individual-chart").getByRole("heading", { name: "Ellis Hart", exact: true, level: 1 });
  await expect(title).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/#\/plans\/[^/]+$/);
  const chartUrl = page.url();

  // The exact trigger from the chart spec: a full-page screenshot.
  await page.screenshot({ fullPage: true });
  await expect(title).toBeVisible();
  expect(page.url()).toBe(chartUrl);

  // A real resize through the phone breakpoint and back.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".msh-brand")).toBeVisible({ timeout: 30_000 });
  expect(page.url()).toBe(chartUrl);
  await page.setViewportSize({ width: 1440, height: 1050 });
  await expect(title).toBeVisible({ timeout: 30_000 });
  expect(page.url()).toBe(chartUrl);

  await page.reload();
  await expect(title).toBeVisible({ timeout: 30_000 });
  expect(page.url()).toBe(chartUrl);
});

realClockTest.describe("phone width, stale desktop address", () => {
  // agency-logo-phone.spec.ts hit this intermittently: a desktop page,
  // the window narrowed to a phone, then an immediate reload. The shell
  // stands over the desktop page's address; that reload must come back to
  // the shell, not force the desktop layout at phone width.
  realClockTest("a reload right after the window goes narrow comes back to the shell", async ({ page }) => {
    await signIn(page, "sarah.mitchell", "auto");
    await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/#\/settings$/);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.reload();
    await expect(page.locator(".msh-brand")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".topbar")).toHaveCount(0);
  });
});

/**
 * T171 state legs (partner retest, 2026-12-11). #453 made the PAGE survive
 * a reload; two pieces of state on it still did not:
 *  - the Employee Hub's selected tab reset to My Schedule (an HR seat on
 *    Team Schedule reloaded onto her own "No shifts this week");
 *  - in the phone shell, a reload on My Hub came back to the shell's Home.
 * The tab now rides in the address (#/hub/<tab>); the shell's screen comes
 * back from the reloaded history entry, where the shell already keeps it.
 */
const teamScheduleTab = (page: Page) => page.getByRole("tab", { name: "Team Schedule" });

test("desktop: the hub's selected tab survives a reload and opens from a direct link (HR)", async ({ page, context }) => {
  await signIn(page, "tanya.brooks", "desktop");
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => { window.location.hash = "#/hub"; });
  await expect(hub(page)).toBeVisible({ timeout: 30_000 });
  await teamScheduleTab(page).click();
  await expect(teamScheduleTab(page)).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/#\/hub\/team-schedule$/);

  // Before the fix this reload came back on My Schedule.
  await page.reload();
  await expect(hub(page)).toBeVisible({ timeout: 30_000 });
  await expect(teamScheduleTab(page)).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
  await expect(page).toHaveURL(/#\/hub\/team-schedule$/);

  // Back to the default tab: the plain address again.
  await page.getByRole("tab", { name: "My Schedule" }).click();
  await expect(page).toHaveURL(/#\/hub$/);

  // A deep link straight to the tab (a second tab of the same browser).
  const direct = await context.newPage();
  await direct.goto("/#/hub/team-schedule");
  await expect(hub(direct)).toBeVisible({ timeout: 30_000 });
  await expect(teamScheduleTab(direct)).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
});

test("desktop: a hub tab the viewer cannot open falls back to the default tab (DSP)", async ({ page }) => {
  await signIn(page, "alex.morgan", "desktop");
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => { window.location.hash = "#/hub/payroll"; });
  await expect(hub(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "My Schedule" })).toBeVisible();
  await expect(page).toHaveURL(/#\/hub$/);
});

realClockTest.describe("phone width, state legs", () => {
  realClockTest.use({ viewport: { width: 390, height: 844 } });

  realClockTest("the hub's tab survives a reload of the hub opened over the shell", async ({ page }) => {
    await signIn(page, "tanya.brooks", "auto");
    await expect(page.locator("main, .topbar").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    await page.evaluate(() => { window.location.hash = "#/hub"; });
    await expect(hub(page)).toBeVisible({ timeout: 30_000 });
    await openHubSection(page, "Team Schedule");
    await expect(page).toHaveURL(/#\/hub\/team-schedule$/);

    await page.reload();
    await expect(hub(page)).toBeVisible({ timeout: 30_000 });
    await expect(hubSection(page)).toHaveText("Team Schedule", { timeout: 30_000 });
    await expect(page.locator(".mobile-return-bar")).toBeVisible();
  });

  realClockTest("a reload on the shell's My Hub comes back to My Hub; a reload on Home stays Home", async ({ page }) => {
    await signIn(page, "alex.morgan", "auto");
    await expect(page.locator(".msh-brand")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: /My Hub/ }).first().click();
    const shellTitle = page.locator(".msh-subheader strong");
    await expect(shellTitle).toHaveText("My Hub");
    const hubUrl = page.url();

    // Before the fix this reload came back to the shell's Home.
    await page.reload();
    await expect(page.locator(".msh-brand")).toBeVisible({ timeout: 30_000 });
    await expect(shellTitle).toHaveText("My Hub", { timeout: 30_000 });
    await expect(page.locator(".topbar")).toHaveCount(0);
    expect(page.url()).toBe(hubUrl);

    // Home, then a reload, stays Home.
    await page.getByRole("button", { name: "‹ Home" }).click();
    await expect(page.locator(".msh-subheader")).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".msh-brand")).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(2000);
    await expect(page.locator(".msh-subheader")).toHaveCount(0);
    await expect(page.locator(".topbar")).toHaveCount(0);
  });
});
