import { test, expect, type Page } from "./fixtures";

/**
 * An address followed while the phone shell is starting (2026-12-29). A link
 * or notice opened just as sign-in finished was overwritten with Home's own
 * address, or stayed in the address bar over the Home screen. On CI it showed
 * as swap-accept-post-cancel waiting two minutes for the schedule.
 *
 * Where it lands is a matter of milliseconds, so these set the address at an
 * exact point instead of hoping for a slow machine:
 *   - "starting": while the shell is choosing its first screen;
 *   - "on screen": Home has just been drawn and the shell is not listening yet.
 */
const CEDAR = "00000000-0000-4000-8000-000000000011";
const SARAH = "00000000-0000-4000-8000-000000000201";

async function signInAndFollow(page: Page, hash: string, moment: "starting" | "on screen") {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.addInitScript(({ hash, moment, siteKey, cedar }) => {
    localStorage.setItem("complyrer.viewMode", "mobile");
    localStorage.setItem(siteKey, cedar);
    const follow = () => {
      if (sessionStorage.getItem("followed")) return;
      sessionStorage.setItem("followed", moment);
      location.hash = hash;
    };
    if (moment === "starting") {
      // The shell reads the remembered home while it picks its first screen.
      const read = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (key === siteKey) follow();
        return read.call(this, key);
      };
    } else {
      // Runs straight after the drawing, ahead of anything the app does next.
      new MutationObserver(() => {
        if (document.querySelector(".msh-greeting-title")) follow();
      }).observe(document, { childList: true, subtree: true });
    }
  }, { hash, moment, siteKey: `complyrer.mobileSite.${SARAH}`, cedar: CEDAR });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("followed")), { timeout: 30_000 }).toBe(moment);
}

for (const [hash, title] of [["#/scheduling", "Scheduling"], ["#/messages", "Messages"], ["#/health", "Health"]] as const) {
  for (const moment of ["starting", "on screen"] as const) {
    test(`${hash} followed while the phone shell is ${moment} opens, and Back returns Home`, async ({ page }) => {
      await signInAndFollow(page, hash, moment);
      const screen = page.locator(".msh-subheader").getByText(title, { exact: true });
      await expect(screen).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${hash}$`));
      await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/address-${title}-${moment.replace(" ", "-")}.png` });
      await page.goBack();
      await expect(page.getByRole("heading", { name: "Today at Cedar House" })).toBeVisible();
      await expect(page).not.toHaveURL(new RegExp(`${hash}$`));
    });
  }
}
