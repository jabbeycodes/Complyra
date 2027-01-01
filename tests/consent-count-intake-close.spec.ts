import { test, expect, homePickerShown, type Page } from "./fixtures";

/**
 * Simulator 2026-12-31. A person's consent row and the record it opens give
 * one count and name what is not signed yet; a resumed intake draft can be
 * closed without starting a new intake or leaving the page.
 */
test.setTimeout(120_000);
const TAP = 48;
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/consent-count-${name}.png` });

async function signIn(page: Page, mode: "mobile" | "desktop", hash: string) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((to) => window.localStorage.setItem("complyrer.viewMode", to), mode);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  if (mode === "desktop") await expect(page.locator(".app-shell")).toBeVisible({ timeout: 30_000 });
  else if (await homePickerShown(page)) await page.getByRole("button", { name: /Willow House/ }).first().click();
  await page.evaluate((to) => void (location.hash = to), hash);
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const [mode, width] of [["desktop", 1440], ["mobile", 390], ["mobile", 320]] as const) {
  test(`${mode} ${width}px: an unsigned renewal shows in the row and the open record`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, mode, "#/consents");
    await page.getByRole("button", { name: /^All/ }).click();
    // Someone with eight of the nine required consents signed and one missing.
    const row = page.locator(".cw-row").filter({ hasText: "8 of 9 current" }).first();
    const count = row.locator('td[data-label="Required consents"]');
    await row.locator(".cw-name").click();
    const panel = page.getByRole("dialog");
    const draft = async (type: string, open: "New draft" | "Renew") => {
      const line = panel.locator(".consent-table tbody tr").filter({ has: page.locator(".cx-type", { hasText: type }) });
      await line.getByRole("button", { name: open }).click();
      const form = panel.locator("form.cx-form").filter({ hasText: "New consent draft" });
      await form.getByLabel("What the consent covers").fill("Test consent.");
      await form.getByLabel("Giver’s name").fill("Test Signer");
      await form.getByLabel("Signed date (required to activate)").fill("2026-01-02");
      await form.getByLabel("Expiry or review date").fill("2099-01-02");
      await form.getByRole("button", { name: "Save draft" }).click();
      await expect(form).toHaveCount(0);
      return line;
    };
    const missing = await draft("Law enforcement safety coordination", "New draft");
    await expect(panel.locator(".cw-panel-count")).toContainText("Not signed yet");
    await missing.locator("summary").click();
    await missing.getByRole("button", { name: "Activate signed consent" }).click();
    await expect(panel.locator(".cw-panel-count")).toContainText("9 of 9 current");

    await draft("Photo/media release", "Renew");
    const header = panel.locator(".cw-panel-count");
    await expect(header).toContainText("9 of 9 in force");
    await expect(header).toContainText("Photo/media release");
    await expect(panel.locator(".cx-standing")).toContainText("Not signed yet: Photo/media release.");
    await expect(panel.getByText("Everything is current")).toHaveCount(0);
    await header.scrollIntoViewIfNeeded();
    await shot(page, `panel-${mode}-${width}`);
    const said = (await header.innerText()).replace(/\s+/g, " ").trim();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    const same = page.locator(".cw-row").filter({ hasText: "9 of 9 in force" }).locator('td[data-label="Required consents"]');
    expect((await same.innerText()).replace(/\s+/g, " ").trim()).toBe(said);
    await expect(count).toHaveCount(0);
    await same.scrollIntoViewIfNeeded();
    await shot(page, `row-${mode}-${width}`);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });

  test(`${mode} ${width}px: a resumed intake draft closes and stays saved`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, mode, "#/intake");
    const panel = page.locator(".intake-panel");
    await panel.getByRole("tab", { name: /Add by hand/ }).click();
    const name = panel.getByLabel("Legal name");
    await name.fill("Test Draft Person");
    await panel.getByRole("button", { name: "Save draft", exact: true }).click();
    const row = page.locator(".intake-draft-row").filter({ hasText: "Test Draft Person" });
    const close = panel.getByRole("button", { name: "Close draft" });
    await expect(close).toHaveCount(2);
    for (const at of [0, 1]) {
      const box = (await close.nth(at).boundingBox())!;
      expect(Math.round(box.height)).toBeGreaterThanOrEqual(TAP);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    await close.first().scrollIntoViewIfNeeded();
    await shot(page, `intake-open-${mode}-${width}`);
    expect(await sideways(page)).toBeLessThanOrEqual(0);

    // Nothing changed: closes at once, and focus lands on the draft's Resume.
    await close.last().click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(close).toHaveCount(0);
    await expect(row.getByRole("button", { name: "Resume" })).toBeFocused();
    await expect(page.locator(".intake-closed")).toContainText("It is still saved here.");
    await shot(page, `intake-closed-${mode}-${width}`);

    // Something typed: asks; keeping on keeps it, discarding leaves the draft.
    await row.getByRole("button", { name: "Resume" }).click();
    await name.fill("Changed Name");
    await close.last().click();
    const question = page.getByRole("alertdialog", { name: "Discard your changes?" });
    await shot(page, `intake-ask-${mode}-${width}`);
    await question.getByRole("button", { name: "Keep editing" }).click();
    await expect(name).toHaveValue("Changed Name");
    await close.last().click();
    await question.getByRole("button", { name: "Discard changes" }).click();
    await expect(question).toHaveCount(0);
    await expect(row.getByRole("button", { name: "Resume" })).toBeFocused();
    await expect(row).toContainText("Test Draft Person");
  });
}
