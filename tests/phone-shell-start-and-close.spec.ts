import { test, expect, type Page } from "./fixtures";

/**
 * Phone shell defects of 2026-12-22 that #532 (addresses) and #538 (marked
 * item, form actions) do not cover: where a screen starts, which item a
 * task's page marks, a visible way out of More, keyboard focus under the
 * navigation, and the house ring's legend.
 */
test.setTimeout(120_000);

async function toShellHome(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const home = page.getByRole("heading", { name: "Today at Cedar House" });
  const picker = page.getByText("Select your home");
  await expect(home.or(picker).first()).toBeVisible({ timeout: 30_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(home).toBeVisible();
}
const nav = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name, exact: true });
const toEnd = (page: Page) => page.evaluate(() => window.scrollTo({ top: 1e6, behavior: "instant" }));
const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

test.describe("at 390px", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("every tap in the navigation starts its screen at the top", async ({ page }) => {
    await toShellHome(page);
    await toEnd(page);
    expect(await scrollY(page)).toBeGreaterThan(300);
    await nav(page, "Tasks").click();
    await expect(page.getByText("Your due and priority work")).toBeVisible();
    await expect.poll(() => scrollY(page)).toBe(0);

    // Home tapped again while Home is already on screen.
    await nav(page, "Home").click();
    await toEnd(page);
    await nav(page, "Home").click();
    await expect.poll(() => scrollY(page)).toBe(0);

    // Home tapped at the end of a full page: the reported "Home opens at the bottom".
    await nav(page, "Dashboard").click();
    await expect(page.getByRole("heading", { name: "Dashboard" }).first()).toBeVisible();
    // The navigation folds away on a scroll, not on a single jump.
    const fold = page.getByRole("button", { name: "Show navigation" });
    await expect(async () => {
      await page.evaluate(() => window.scrollTo({ top: 200, behavior: "instant" }));
      await page.waitForTimeout(100);
      await toEnd(page);
      await expect(fold).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    expect(await scrollY(page)).toBeGreaterThan(300);
    await fold.click();
    await nav(page, "Home").click();
    await expect(page.getByRole("heading", { name: "Today at Cedar House" })).toBeInViewport();
    await expect.poll(() => scrollY(page)).toBe(0);

    // My Hub and the sections inside it.
    await page.locator(".msh-tile", { hasText: "My Hub" }).click();
    await expect.poll(() => scrollY(page)).toBe(0);
    await toEnd(page);
    await page.locator(".msh-main").getByRole("button", { name: /^Documents/ }).click();
    await expect.poll(() => scrollY(page)).toBe(0);
  });

  test("a task's page keeps Tasks marked; the same chart from People marks People", async ({ page }) => {
    await toShellHome(page);
    await nav(page, "Tasks").click();
    await page.locator(".msh-main .msh-row", { hasText: "Ellis Hart" }).first().click();
    await expect(page.locator(".topbar")).toBeVisible();
    await expect(nav(page, "Tasks")).toHaveAttribute("aria-current", "page");
    await expect(nav(page, "People")).not.toHaveAttribute("aria-current", "page");
    await nav(page, "People").click();
    await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
    await expect(page.locator(".topbar")).toBeVisible();
    await expect(nav(page, "People")).toHaveAttribute("aria-current", "page");
  });

  test("More has a visible Close, and keyboard focus is never under the navigation", async ({ page }) => {
    await toShellHome(page);
    await nav(page, "More").click();
    const sheet = page.getByRole("dialog", { name: "More" });
    const close = sheet.getByRole("button", { name: "Close", exact: true });
    await expect(close).toBeInViewport();
    const box = (await close.boundingBox())!;
    expect(Math.round(box.height)).toBeGreaterThanOrEqual(48);
    expect(Math.round(box.width)).toBeGreaterThanOrEqual(48);
    // Still on screen at the end of the list.
    await sheet.getByRole("button", { name: /Sign out/ }).scrollIntoViewIfNeeded();
    await expect(close).toBeInViewport();
    await close.click();
    await expect(sheet).toHaveCount(0);

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.locator(".msh-site-chip").focus();
    const hidden: string[] = [];
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press("Tab");
      const under = await page.evaluate(() => {
        const el = document.activeElement!;
        if (!el.closest(".msh-main")) return null;
        const bar = document.querySelector(".msh-bottomnav")!.getBoundingClientRect();
        return el.getBoundingClientRect().bottom > bar.top + 1 ? el.textContent!.slice(0, 40) : null;
      });
      if (under) hidden.push(under);
    }
    expect(hidden).toEqual([]);
  });
});

test("the house ring's legend never runs under its counts in the phone view on a wide window", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "mobile"));
  await toShellHome(page);
  await page.getByRole("button", { name: /Cedar House: .*Open the house page/ }).click();
  await expect(page.locator(".site-hero .status-mix-legend li")).not.toHaveCount(0);
  const rows = await page.locator(".site-hero .status-mix-legend li").evaluateAll((items) =>
    items.map((li) => {
      const label = document.createRange();
      label.selectNodeContents(li.querySelector("button")!);
      return {
        gap: li.querySelector("strong")!.getBoundingClientRect().left - label.getBoundingClientRect().right,
        target: li.querySelector("button")!.getBoundingClientRect().height,
      };
    }),
  );
  for (const row of rows) {
    expect(row.gap).toBeGreaterThanOrEqual(4);
    expect(Math.round(row.target)).toBeGreaterThanOrEqual(48);
  }
});
