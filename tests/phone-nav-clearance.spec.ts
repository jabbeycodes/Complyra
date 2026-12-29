import { test, expect, type Page } from "./fixtures";

/**
 * Bottom navigation clearance, one rule for every pinned action row
 * (--nav-clear and .clear-of-nav): the row sits on the navigation, whether
 * that is the open bar or the slim one it collapses to. Never under it, and
 * never floating above it with the form cut off beneath. While its card is
 * only just coming in there is no room for it, so it is not shown yet, and a
 * row nobody can see takes no taps: they reach the heading or field in sight.
 */
test.setTimeout(90_000);

const SIZES = [
  { width: 390, height: 844 },
  { width: 320, height: 568 },
] as const;

async function signIn(page: Page, username = "sarah.mitchell", provider = "EVERGREEN-MO") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByLabel("Provider code").fill(provider);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const nav = page.getByRole("navigation", { name: "Mobile" });
  const picker = page.getByText("Select your home");
  await expect(nav.or(picker).first()).toBeVisible({ timeout: 30_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(nav).toBeVisible();
}

const open = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);

/** Scrolls a row's card past, down then up, and reports where the row was wrong. */
const passes = (page: Page, row: string) =>
  page.evaluate(async (selector) => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const el = [...document.querySelectorAll<HTMLElement>(selector)].find((node) => node.offsetHeight)!;
    const card = el.parentElement!;
    const wrong: string[] = [];
    const held = { open: 0, slim: 0 };
    let unseen = 0;
    // A finger lands anywhere on the row, so every button is tried near its edges and middle.
    const takes = (top: number) =>
      [...el.querySelectorAll("button")].map((button) => {
        const b = button.getBoundingClientRect();
        const spots = [0.1, 0.5, 0.9].flatMap((x) => [0.15, 0.5, 0.85].map((y) => [b.left + b.width * x, b.top + b.height * y]));
        return spots.filter(([, y]) => y > 0 && y < top).map(([x, y]) => el.contains(document.elementFromPoint(x, y)));
      }).flat();
    const from = Math.max(0, card.getBoundingClientRect().top + scrollY - innerHeight);
    const to = Math.min(card.getBoundingClientRect().bottom + scrollY, document.documentElement.scrollHeight - innerHeight);
    const stops: number[] = [];
    for (let y = from; y <= to; y += 50) stops.push(y);
    for (const y of [...stops, ...[...stops].reverse()]) {
      scrollTo({ top: y, behavior: "instant" });
      await frame();
      await frame();
      const slim = document.querySelector(".msh-bottomnav-remnant");
      const top = (slim ?? document.querySelector(".msh-bottomnav-dock"))!.getBoundingClientRect().top;
      const box = el.getBoundingClientRect();
      const around = card.getBoundingClientRect();
      const style = getComputedStyle(card);
      // Still coming in: like the rest of its card, it is below the page's edge.
      const entering = box.top - around.top - parseFloat(style.paddingTop) - parseFloat(style.borderTopWidth) < 2;
      // Already in its own place at the card's end.
      const home = around.bottom - box.bottom - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth) < 12;
      const off = Math.round(box.bottom - top);
      const shown = parseFloat(getComputedStyle(el).opacity);
      // Its card has only just come in, so the row cannot be clear yet: it waits unseen, not cut in half.
      if (entering && off > 1 && box.top < top && shown > 0.05) wrong.push(`${Math.round(y)}: cut off by ${off}px on the way in`);
      const taps = takes(top);
      if (shown < 0.5 && taps.length) {
        unseen += 1;
        if (taps.some(Boolean)) wrong.push(`${Math.round(y)}: takes taps while unseen`);
      }
      if (shown === 1 && off <= 1 && box.top > innerHeight / 2 && taps.includes(false)) wrong.push(`${Math.round(y)}: shown but misses taps`);
      if (entering || box.bottom < 0) continue;
      if (off > 1) wrong.push(`${Math.round(y)}: ${off}px under`);
      else if (!home && off < -3) wrong.push(`${Math.round(y)}: floats ${-off}px above`);
      else if (home && around.top < top - 200 && shown < 1) wrong.push(`${Math.round(y)}: faded in its own place`);
      else if (!home && shown === 1) held[slim ? "slim" : "open"] += 1;
    }
    const small = [...el.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().height < 48).length;
    return { wrong, held, unseen, small, paint: getComputedStyle(el).backgroundColor };
  }, row);

async function expectOnTheBar(page: Page, row: string) {
  await expect(page.locator(row).first()).toBeAttached();
  const seen = await passes(page, row);
  expect(seen.wrong).toEqual([]);
  expect(seen.held.slim, "held on the slim bar").toBeGreaterThan(0);
  expect(seen.small, "buttons under 48px").toBe(0);
  expect(seen.paint, "the row is solid").not.toBe("rgba(0, 0, 0, 0)");
  return seen;
}

for (const size of SIZES) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test("Post shift sits on the navigation, open or slim", async ({ page }) => {
      await signIn(page);
      await open(page, "#/hub/open-shifts");
      await page.getByRole("button", { name: "Post coverage" }).click();
      await expect(page.getByRole("heading", { name: "Post coverage" })).toBeVisible();
      // The bar steps aside while a field has focus; leave it to measure both.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const seen = await expectOnTheBar(page, ".hub-inline-form > .phone-form-actions");
      expect(seen.held.open, "held on the open bar").toBeGreaterThan(0);
      expect(seen.unseen, "caught on its way in").toBeGreaterThan(0);
    });

    test("Save appointment sits on the navigation", async ({ page }) => {
      await signIn(page);
      await open(page, "#/appointments");
      await page.getByRole("button", { name: "Add appointment" }).click();
      // The bar steps aside while a field has focus; leave it to measure the row.
      await expect(page.locator("form.appointment-form :focus")).toBeAttached();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await expectOnTheBar(page, ".phone-form-actions");
    });

    test("the chart's shift note Save is above the navigation, not behind it", async ({ page }) => {
      await signIn(page);
      await open(page, "#/individuals");
      await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
      await expect(page.locator(".individual-chart")).toBeVisible();
      await page.getByRole("button", { name: /^(New|Add|Write).*note/i }).first().click();
      await expect(page.getByRole("button", { name: "Save note" })).toBeAttached();
      await page.locator(".overview-editor-actions", { hasText: "Save note" }).evaluate((el) => el.setAttribute("data-row", ""));
      await expectOnTheBar(page, "[data-row]");
    });

    test("the checklist's Sign & submit follows the navigation down", async ({ page }) => {
      await signIn(page);
      await open(page, "#/weekly-checklist");
      const bar = page.locator(".checklist-sticky-bar");
      await expect(bar).toBeVisible();
      // Two moves: the bar takes its bearings from the first, as in a real scroll.
      for (const top of [200, 400]) {
        await page.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), top);
        await page.waitForFunction((y) => scrollY === y, top);
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      }
      const slim = page.locator(".msh-bottomnav-remnant");
      await expect(slim).toBeVisible();
      const gap = (await slim.boundingBox())!.y - (await bar.boundingBox())!.y - (await bar.boundingBox())!.height;
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(6);
    });

    test("T726: a report's Print and Download stay on the navigation", async ({ page }) => {
      await signIn(page);
      await open(page, "#/reports");
      await expect(page.locator(".report-card-actions").first()).toBeAttached();
      await page.locator(".report-card-actions").nth(2).evaluate((el) => el.setAttribute("data-row", ""));
      const seen = await passes(page, "[data-row]");
      expect(seen.wrong).toEqual([]);
      expect(seen.unseen, "caught on its way in").toBeGreaterThan(0);
      expect(seen.small).toBe(0);
    });

    test("a row still coming in takes no taps, and the keyboard brings it into sight", async ({ page }) => {
      await signIn(page);
      await open(page, "#/hub/open-shifts");
      await page.getByRole("button", { name: "Post coverage" }).click();
      // The bar steps aside while a field has focus; leave it to measure both.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const row = page.locator(".hub-inline-form > .phone-form-actions");
      await expect(row).toBeAttached();
      await row.evaluate((el) => el.addEventListener("click", () => el.setAttribute("data-tapped", ""), true));
      const comeIn = async () => {
        await row.evaluate((el) => {
          const card = el.parentElement!;
          scrollTo({ top: card.getBoundingClientRect().top + scrollY - innerHeight + 150, behavior: "instant" });
        });
        await expect(row).toHaveCSS("opacity", "0");
      };

      await comeIn();
      const button = row.getByRole("button").first();
      const box = (await button.boundingBox())!;
      const clear = (await page.locator(".msh-bottomnav-remnant, .msh-bottomnav-dock").first().boundingBox())!.y;
      expect(box.y + 8, "the tap is above the navigation").toBeLessThan(clear);
      await page.mouse.click(box.x + box.width / 2, box.y + 8);
      await expect(row).not.toHaveAttribute("data-tapped");

      // Unseen is not gone: Tab from the field before it still reaches the row, and shows it.
      await row.evaluate((el) => {
        const before = [...el.parentElement!.querySelectorAll<HTMLElement>("input, select, textarea, button")].filter(
          (node) => !el.contains(node) && node.offsetHeight && node.tabIndex >= 0 && !node.matches(":disabled"),
        );
        before.at(-1)!.focus({ preventScroll: true });
      });
      await comeIn();
      await page.keyboard.press("Tab");
      await expect(row.locator("button:focus")).toHaveCount(1);
      await expect(row).toHaveCSS("opacity", "1");
      await expect(row).toHaveCSS("pointer-events", "auto");
      const under = await row.evaluate((el) => {
        const bar = (document.querySelector(".msh-bottomnav-remnant") ?? document.querySelector(".msh-bottomnav-dock"))!;
        return document.activeElement!.getBoundingClientRect().bottom - bar.getBoundingClientRect().top;
      });
      expect(under, "the focused button is clear of the navigation").toBeLessThanOrEqual(1);
      await page.keyboard.press("Enter");
      await expect(row).toHaveAttribute("data-tapped", "");
    });

    test("nothing shows around the platform owner's navigation", async ({ page }) => {
      await signIn(page, "platform.owner", "COMPLYRER-MO");
      const shown = await page.evaluate(() => {
        const bar = document.querySelector(".op-bottomnav")!.getBoundingClientRect();
        return [3, innerWidth - 3]
          .flatMap((x) => [bar.top + 3, bar.bottom - 3, innerHeight - 2].map((y) => document.elementFromPoint(x, y)))
          .filter((el) => el && !el.closest(".msh-bottomnav, .msh-bottomnav-dock"))
          .map((el) => el!.className || el!.tagName);
      });
      expect(shown).toEqual([]);
    });
  });
}
