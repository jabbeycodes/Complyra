import type { Locator } from "@playwright/test";
import { test, expect, homePickerShown, type Page } from "./fixtures";

/**
 * The phone's shared chrome (sim, 2026-12-26): the navigation drawer, the More
 * sheet and the bottom navigation, on a phone and in Mobile view on a computer.
 *
 * Headless Chromium hides scrollbars, which hid two of these defects from every
 * other spec. They are drawn here, as on a computer.
 */
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });
test.setTimeout(90_000);

const SIZES = [[320, 568], [360, 640], [390, 844], [1280, 800], [1440, 900]] as const;

async function signIn(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "mobile"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(bar(page)).toBeVisible();
}

const bar = (page: Page) => page.getByRole("navigation", { name: "Mobile" });
const tab = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true });
const open = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/${name}-${page.viewportSize()!.width}.png` });

/** The scrollbar has no box of its own: a track nobody painted shows the panel behind it. */
const trackColor = (part: Locator) =>
  part.evaluate((el) => getComputedStyle(el).scrollbarColor.replace(/^rgba?\([^)]*\)\s*/, ""));
const CLEAR = "rgba(0, 0, 0, 0)";

async function expectSheetHolds(page: Page, sheet: Locator) {
  const seen = await sheet.evaluate(async (el) => {
    const scrollers = [el, ...el.querySelectorAll("*")].filter(
      (node) => /auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1,
    );
    const list = scrollers[0];
    list?.scrollTo({ top: (list.scrollHeight - list.clientHeight) / 2, behavior: "instant" });
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const box = (node: Element) => {
      const { top, bottom, left, right } = node.getBoundingClientRect();
      return { top, bottom, left, right };
    };
    const foot = el.querySelector(".msh-sheet-foot");
    return {
      scrollers: scrollers.length,
      isSheet: list === el,
      list: list && box(list),
      sheet: box(el),
      title: box(el.querySelector(".msh-sheet-title")!),
      foot: foot && box(foot),
      radius: parseFloat(getComputedStyle(el).borderTopRightRadius),
    };
  });
  expect(seen.scrollers, "one part scrolls").toBe(1);
  expect(seen.isSheet, "the list scrolls, not the sheet around it").toBe(false);
  // The scrollbar is as tall as the list: clear of the round corner and the title.
  expect(seen.list!.top).toBeGreaterThanOrEqual(seen.sheet.top + seen.radius);
  expect(seen.list!.top).toBeGreaterThanOrEqual(seen.title.bottom - 0.5);
  expect(seen.list!.right).toBeLessThanOrEqual(seen.sheet.right + 0.5);
  return seen;
}

for (const [width, height] of SIZES) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test("the open drawer has the screen to itself: no bottom navigation over it", async ({ page }) => {
      await signIn(page);
      await open(page, "#/appointments");
      await expect(bar(page)).toBeVisible();
      const menu = page.getByRole("button", { name: "Open navigation" });
      await menu.click();
      const drawer = page.locator(".sidebar.mobile-open");
      await expect(drawer).toBeVisible();
      await shot(page, "drawer");
      await expect(page.locator(".msh-bottomnav, .msh-bottomnav-dock, .msh-bottomnav-remnant")).toHaveCount(0);

      // The drawer's scrollbar is part of its panel, and it is the only one.
      expect(await trackColor(drawer), "the drawer shows behind its scrollbar").toBe(CLEAR);
      await page.mouse.move(width - 20, height / 2);
      const before = await page.evaluate(() => scrollY);
      await page.mouse.wheel(0, 400);
      await page.evaluate(() => new Promise((done) => setTimeout(done, 150)));
      expect(await page.evaluate(() => scrollY), "the page behind stays put").toBe(before);

      // Its last control is whole, and takes the tap.
      const last = drawer.locator(".profile");
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
      await last.click({ trial: true });

      await drawer.getByRole("button", { name: "Close navigation" }).click();
      await expect(bar(page)).toBeVisible();
      await expect(tab(page, "More")).toHaveAttribute("aria-current", "page");
    });

    test("More: the list scrolls between its title and Sign out", async ({ page }) => {
      await signIn(page);
      for (const place of ["home", "page"] as const) {
        if (place === "page") {
          await open(page, "#/appointments");
          await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
        }
        await tab(page, "More").click();
        const sheet = page.getByRole("dialog", { name: "More" });
        await expect(sheet).toBeVisible();
        const seen = await expectSheetHolds(page, sheet);
        await shot(page, `more-${place}`);
        expect(seen.list!.bottom, "no row goes under Sign out").toBeLessThanOrEqual(seen.foot!.top + 0.5);
        expect(Math.abs(seen.foot!.bottom - seen.sheet.bottom)).toBeLessThanOrEqual(1);
        expect(Math.abs(seen.foot!.right - seen.sheet.right), "Sign out's band is the full width").toBeLessThanOrEqual(1);
        expect(await trackColor(sheet.locator(".msh-sheet-body"))).toBe(CLEAR);

        // By keyboard, the last row comes up whole above Sign out.
        const last = sheet.getByRole("button", { name: /^Desktop view/ });
        await last.focus();
        const row = (await last.boundingBox())!;
        expect(row.y + row.height).toBeLessThanOrEqual((await sheet.locator(".msh-sheet-foot").boundingBox())!.y + 0.5);
        await page.keyboard.press("Escape");
        await expect(sheet).toHaveCount(0);
      }
    });

    test("the pill is on the open tab, holds its whole name and touches no other", async ({ page }) => {
      await signIn(page);
      const expectPillOn = async (name: string) => {
        await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
        const read = () =>
          bar(page).evaluate((nav) => {
            const pill = nav.querySelector(".msh-nav-bead")!.getBoundingClientRect();
            const items = [...nav.querySelectorAll<HTMLElement>(".msh-nav-item")];
            const on = items.find((item) => item.hasAttribute("aria-current"))!.getBoundingClientRect();
            const wrong: string[] = [];
            if (Math.abs(pill.left - on.left) > 1 || Math.abs(pill.right - on.right) > 1) wrong.push("pill is off its tab");
            for (const item of items) {
              const word = item.querySelector(".msh-nav-label")!;
              const { left, right } = word.getBoundingClientRect();
              const mine = item.hasAttribute("aria-current");
              if (mine && (left < pill.left || right > pill.right)) wrong.push(`${word.textContent} runs out of the pill`);
              if (!mine && left < pill.right && right > pill.left) wrong.push(`pill covers ${word.textContent}`);
              if (item.getBoundingClientRect().width < 48) wrong.push(`${word.textContent} is under 48px`);
            }
            return wrong;
          });
        await expect.poll(read, `pill on ${name}`).toEqual([]);
        await shot(page, `pill-${name.toLowerCase()}`);
      };
      await expectPillOn("Home");
      await tab(page, "Tasks").click();
      await expectPillOn("Tasks");
      await tab(page, "People").click();
      await expectPillOn("People");
      await tab(page, "Dashboard").click();
      await expectPillOn("Dashboard");
      // Every way in: an address, and a More row.
      await open(page, "#/individuals");
      await expectPillOn("People");
      await open(page, "#/scheduling");
      await expectPillOn("More");
      await open(page, "#/staff");
      await expectPillOn("More");
    });

    test("other sheets scroll the same way", async ({ page }) => {
      await signIn(page);
      await open(page, "#/hub");
      await page.getByRole("navigation", { name: "Employee Hub sections" }).getByRole("button").click();
      const sections = page.getByRole("dialog", { name: "Employee Hub sections" });
      await expect(sections).toBeVisible();
      await expectSheetHolds(page, sections);
      await shot(page, "hub-sections");
    });
  });
}
