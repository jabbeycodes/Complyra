import { test, expect, homePickerShown, type Page } from "./fixtures";

/**
 * The consents register reads as one card per Individual wherever the phone
 * layout is on: a real phone, and the mobile view's column on a wide window.
 * That column kept the wide table, so Signature requests and the Open arrow
 * sat past the right edge (sim finding, 2026-12-27).
 */
test.setTimeout(90_000);
const TAP = 48;

async function openRegister(page: Page, mode: "mobile" | "desktop") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((to) => window.localStorage.setItem("complyrer.viewMode", to), mode);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("james.wilson");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  if (mode === "desktop") await expect(page.locator(".app-shell")).toBeVisible({ timeout: 30_000 });
  else if (await homePickerShown(page)) await page.getByRole("button", { name: /Willow House/ }).first().click();
  await page.evaluate(() => (location.hash = "#/consents"));
  await expect(page.getByRole("heading", { name: "Rights & consents", exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^All/ }).click();
  await expect(page.locator(".cw-row").first()).toBeVisible();
}

/** What runs past the phone column, or makes the register scroll sideways. */
const pastTheEdge = (page: Page) =>
  page.evaluate(() => {
    const right = Math.min(innerWidth, document.querySelector(".main-shell")!.getBoundingClientRect().right);
    const out = [...document.querySelectorAll(".cw *")]
      .filter((el) => !el.closest("thead, caption, .sr-only") && el.getBoundingClientRect().right > right + 0.5)
      .map((el) => `${el.tagName}.${el.getAttribute("class") ?? ""} ${el.textContent?.slice(0, 30)}`);
    for (const el of [document.documentElement, document.querySelector(".cw-table")!.parentElement!]) {
      if (el.scrollWidth > el.clientWidth) out.push(`${el.tagName} scrolls ${el.scrollWidth} in ${el.clientWidth}`);
    }
    return out;
  });

for (const width of [320, 360, 390, 800, 1280]) {
  test(`phone layout at ${width}px: every column and Open are on screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openRegister(page, "mobile");
    await expect(page.locator(".app-shell.mobile-context")).toBeVisible();
    // Polled: the shared stacking labels a table the frame after it is added.
    await expect.poll(() => pastTheEdge(page), { timeout: 5_000 }).toEqual([]);

    const card = page.locator(".cw-row").first();
    for (const label of ["Rights packet", "Required consents", "Next renewal", "Signature requests"]) {
      const cell = card.locator(`td[data-label="${label}"]`);
      await expect(cell, label).toBeVisible();
      expect(await cell.evaluate((el) => getComputedStyle(el, "::before").content), label).toBe(`"${label}"`);
      expect((await cell.innerText()).trim(), label).not.toBe("");
    }
    // A verdict is an icon and words, never colour alone.
    const badge = card.locator(".status-badge").first();
    await expect(badge.locator('[aria-hidden="true"]').first()).toBeVisible();
    expect((await badge.innerText()).trim()).toMatch(/[A-Za-z]/);

    for (const control of await page.locator(".cw-toolbar button, .cw-toolbar select, .cw-toolbar input").all()) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(TAP);
    }
    const name = card.locator(".cw-name");
    const area = await name.evaluate((el) => {
      const after = getComputedStyle(el, "::after");
      return [parseFloat(after.width), parseFloat(after.height)];
    });
    expect(Math.min(...area), "the name answers to a finger-sized area").toBeGreaterThanOrEqual(TAP);

    // Both ways in work: the arrow, and the name.
    const person = (await name.innerText()).trim();
    const panel = page.getByRole("dialog", { name: person });
    for (const target of [card.locator(".cw-chevron svg"), name]) {
      await target.click();
      await expect(panel).toBeVisible();
      expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
    }
  });
}

test("the desktop register is still a table, with Open on screen", async ({ page }) => {
  await openRegister(page, "desktop");
  await expect(page.getByRole("columnheader", { name: "Signature requests" })).toBeVisible();
  expect(await page.locator(".cw-row").first().evaluate((el) => getComputedStyle(el).display)).toBe("table-row");
  expect(await pastTheEdge(page)).toEqual([]);
});
