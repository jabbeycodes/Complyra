import { test, expect } from "./fixtures";

/** F-720-2: the menu called one sign-in "Agency administrator" and its profile called it "House Manager". */
test("the profile names the role the menu names", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ timeout: 3_000 }).then(() => page.keyboard.press("Escape")).catch(() => undefined);
  const opener = page.getByRole("button", { name: "Your profile" });
  await expect(opener.locator("small")).toHaveText("Agency administrator");
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Your profile" });
  await expect(dialog.locator(".profile-heading p")).toHaveText("Agency administrator · sarah.mitchell");
});
