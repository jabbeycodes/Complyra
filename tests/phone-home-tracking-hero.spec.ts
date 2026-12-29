import { test, expect, type Page, homePickerShown } from "./fixtures";

/**
 * Phone Home leads with Today's tracking (founder ruling, 2026-12-23): the
 * donut card is the first thing under the greeting, above Up next, the
 * compliance rings and every alert. The figures are the seed's own day, so
 * a ring stuck at 0% or 100% fails here too.
 */
test.setTimeout(120_000);

const SHOT_DIR = process.env.WALKTHROUGH_DIR ?? "playwright-report/screenshots";

async function openHome(page: Page, username = "sarah.mitchell") {
  // 8:30 in the morning, Central, on the seed's service day.
  await page.clock.setFixedTime(new Date("2026-09-12T08:30:00-05:00"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  if (await homePickerShown(page)) {
    await page.getByRole("button", { name: /Cedar House/ }).first().click();
  }
  await expect(page.getByRole("heading", { name: "Today at Cedar House" })).toBeVisible();
  const card = page.getByRole("region", { name: "Today's tracking" });
  await expect(card.locator(".msh-legend-row").first()).toBeVisible({ timeout: 30_000 });
  return card;
}

const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;

for (const width of [320, 360, 390]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("the tracking donut is the hero: first under the greeting, whole and readable", async ({ page }) => {
      const card = await openHome(page);
      await page.screenshot({ path: `${SHOT_DIR}/phone-home-hero-${width}.png` });

      // The very next block after the greeting, so nothing can slip between.
      await expect(page.locator(".msh-greeting + .msh-donut-card")).toHaveCount(1);
      await expect(page.locator(".msh-donut-card")).toHaveCount(1);
      const hero = (await card.boundingBox())!;
      expect((await box(page, ".msh-band")).y).toBeGreaterThan(hero.y + hero.height);
      expect((await box(page, ".msh-upnext")).y).toBeGreaterThan(hero.y + hero.height);

      // On screen without scrolling, clear of the floating navigation.
      const nav = (await page.getByRole("navigation", { name: "Mobile" }).boundingBox())!;
      expect(hero.y + hero.height).toBeLessThanOrEqual(nav.y);

      // Nothing scrolls sideways, and no row's words are cut or spill out.
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      ).toBeLessThanOrEqual(0);
      for (const row of await card.locator(".msh-legend-row").all()) {
        const name = await row.innerText();
        const area = (await row.boundingBox())!;
        expect(area.height, `${name}: height`).toBeGreaterThanOrEqual(48);
        expect(area.width, `${name}: width`).toBeGreaterThanOrEqual(48);
        expect(area.x + area.width, `${name}: right edge`).toBeLessThanOrEqual(hero.x + hero.width);
        for (const part of [".msh-legend-label", ".msh-legend-value"]) {
          const spill = await row.locator(part).evaluate((el) => {
            const words = document.createRange();
            words.selectNodeContents(el);
            return words.getBoundingClientRect().right - el.closest("button")!.getBoundingClientRect().right;
          });
          expect(spill, `${name}: ${part} past the row`).toBeLessThanOrEqual(0);
        }
        // The bar is long enough to read as a meter.
        const bar = (await row.locator(".msh-legend-bar").boundingBox())!;
        expect(bar.width, `${name}: bar`).toBeGreaterThanOrEqual(40);
      }
    });
  });
}

test.describe("390px", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the hero shows the day's real progress, and its rows open the work", async ({ page }) => {
    const card = await openHome(page);
    const rows = await card.locator(".msh-legend-row").evaluateAll((all) =>
      all.map((row) => [".msh-legend-label", ".msh-legend-value"].map((part) => row.querySelector(part)!.textContent)),
    );
    expect(rows).toEqual([
      ["Medications", "2 of 5"],
      ["ISP Data", "0 of 1"],
      ["Checklists", "26 of 26"],
    ]);
    // 28 of 32 across the three.
    await expect(card.locator(".msh-donut-center strong")).toHaveText("88%");
    await expect(card.getByRole("img")).toHaveAccessibleName("Today's tracking is 88 percent complete: Medications 2 of 5, ISP Data 0 of 1, Checklists 26 of 26");

    await card.getByRole("button", { name: /^Medications/ }).click();
    await expect(page.getByRole("button", { name: /Pass meds and record doses/ })).toBeVisible();
  });

  test("the header stays solid as the hero scrolls under it", async ({ page }) => {
    await openHome(page);
    await page.evaluate(() => window.scrollTo(0, 260));
    const header = page.locator(".msh-header");
    expect((await header.boundingBox())!.y).toBe(0);
    const look = await header.evaluate((el) => {
      const style = getComputedStyle(el);
      return { background: style.backgroundColor, opacity: style.opacity };
    });
    expect(look.opacity).toBe("1");
    // A solid colour is rgb(...); any see-through one carries an alpha.
    expect(look.background).toMatch(/^rgb\(/);
  });

  test("a house's own staff get the same hero", async ({ page }) => {
    const card = await openHome(page, "alex.morgan");
    await expect(page.locator(".msh-greeting + .msh-donut-card")).toHaveCount(1);
    await expect(card.getByRole("button", { name: /^Medications/ })).toBeVisible();
  });
});
