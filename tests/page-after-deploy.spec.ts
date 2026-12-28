// Real clock: nothing here depends on the sample date, and reload is the point.
import { test, expect, type Page } from "@playwright/test";

/**
 * F-615-1: the Dashboard crashed the whole app ("Something went wrong") in a
 * tab opened before a deploy. Its code is a separate file, a deploy replaces
 * that file, and the host answers for the missing one with index.html.
 */
test.setTimeout(90_000);

const crashed = (page: Page) => page.getByRole("heading", { name: "Something went wrong" });
const dashboard = (page: Page) => page.getByRole("heading", { name: "Dashboard", exact: true });

/**
 * The host after a deploy: this tab's Dashboard file is gone. `newBuild` says
 * whether index.html already names another build. A page load gets the build
 * that is live, so everything works again after one. Counts page loads.
 */
async function deploy(page: Page, { newBuild }: { newBuild: boolean }) {
  const live = await (await page.request.get("/")).text();
  const state = { loads: 0, fileGone: true };
  await page.route(/\/assets\/RoleDashboardPage-[^/]*\.js$/, (route) =>
    state.fileGone ? route.fulfill({ contentType: "text/html", body: live }) : route.continue());
  await page.route(/^http:\/\/[^/]+\/$/, (route) => {
    if (route.request().resourceType() === "document") {
      state.loads += 1;
      if (newBuild) state.fileGone = false;
      return route.continue();
    }
    return route.fulfill({
      contentType: "text/html",
      body: newBuild ? live.replace(/\/assets\/index-[^"]+\.js/, "/assets/index-nextbuild.js") : live,
    });
  });
  return state;
}

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".msh-main").or(page.locator(".topbar")).first()).toBeVisible({ timeout: 60_000 });
}

for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test.describe(`${size.width}px`, () => {
    test.use({ viewport: size });
    // The phone's bottom bar, or the desktop sidebar.
    const open = (page: Page) => page.getByRole("button", { name: "Dashboard", exact: true }).first().click();

    test("a tab from before a deploy opens the Dashboard on the new build", async ({ page }) => {
      await signIn(page);
      const host = await deploy(page, { newBuild: true });
      await open(page);
      await expect(dashboard(page).or(crashed(page))).toBeVisible({ timeout: 30_000 });
      await expect(crashed(page)).toHaveCount(0);
      await expect(page).toHaveURL(/#\/dashboard$/);
      expect(host.loads).toBe(1);
    });

    test("a page that will not load on the same build says so, and never reloads by itself", async ({ page }) => {
      await signIn(page);
      const host = await deploy(page, { newBuild: false });
      await open(page);
      await expect(crashed(page)).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(1_000);
      expect(host.loads).toBe(0);
      host.fileGone = false;
      await page.getByRole("button", { name: "Reload Complyrer" }).click();
      await expect(dashboard(page)).toBeVisible({ timeout: 30_000 });
    });
  });
}
