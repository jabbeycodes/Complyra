import { test, expect, type Page } from "./fixtures";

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

test.describe("phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a reload of #/hub opened over the shell comes back to the hub; the shell's own address reloads to the shell", async ({ page, context }) => {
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
