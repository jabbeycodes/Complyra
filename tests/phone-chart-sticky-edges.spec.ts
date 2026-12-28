import { test, expect, type Locator, type Page } from "./fixtures";

/**
 * Simulator, 2026-12-26: on a phone chart a jump from Sections left the card
 * before it peeking out under the bar, cards were cut flush against the bar, a
 * focused count hid its own label, the Sections sheet stopped mid-row with
 * nothing saying it went on, and the account initials faded into the header.
 */
test.setTimeout(120_000);
const ELLIS = "#/plans/00000000-0000-4000-8000-000000000101";

async function openChart(page: Page) {
  await page.goto("/");
  await page.evaluate(() => window.localStorage.setItem("complyrer.viewMode", "mobile"));
  await page.reload();
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const home = page.getByRole("heading", { name: "Today at Cedar House" });
  const picker = page.getByText("Select your home");
  await expect(home.or(picker).first()).toBeVisible({ timeout: 30_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(home).toBeVisible();
  await page.evaluate((to) => void (location.hash = to), ELLIS);
  await expect(label(page)).toHaveText("Overview", { timeout: 30_000 });
  await expect(page.locator(".mar-card .mar-row").first()).toBeAttached();
  await expect(page.locator("#chart-shift-notes h2")).toHaveText("Shift notes");
  // Opening by address holds the page in place until the person touches
  // something (scrollPlace.ts); a key press is a touch.
  await page.keyboard.press("Shift");
}
const bar = (page: Page) => page.locator(".chart-section-nav");
const label = (page: Page) => bar(page).locator(".section-picker-current strong");
const sheet = (page: Page) => page.getByRole("dialog", { name: "Chart sections" });
const box = async (target: Locator) => {
  const at = (await target.boundingBox())!;
  return { ...at, bottom: at.y + at.height, right: at.x + at.width };
};
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/chart-edges-${name}.png` });
/** The section's card is what shows under the bar, with nothing of the one before. */
async function expectLanded(page: Page, card: string) {
  await expect
    .poll(async () => (await box(page.locator(card).first())).y - (await box(bar(page))).bottom, { message: `${card} below the bar` })
    .toBeGreaterThanOrEqual(0);
  const peeking = await page.locator(".individual-chart").evaluate((root, selector) => {
    const under = root.querySelector(".chart-section-nav")!.getBoundingClientRect().bottom;
    const target = root.querySelector(selector)!;
    const top = target.getBoundingClientRect().top;
    return [...root.querySelectorAll(".chart-grid > *")]
      .filter((el) => !el.contains(target) && el.getBoundingClientRect().height > 0)
      .filter((el) => el.getBoundingClientRect().bottom > under + 0.5 && el.getBoundingClientRect().top < top - 0.5)
      .map((el) => `${el.querySelector("h2")?.textContent}: ${Math.round(el.getBoundingClientRect().bottom - under)}px`);
  }, card);
  expect(peeking, `${card}: the card before it shows under the bar`).toEqual([]);
}

for (const [width, height] of [[320, 568], [360, 740], [390, 844]] as const) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test("a jump leaves nothing of the section before it under the bar", async ({ page }) => {
      await openChart(page);
      for (const [name, card] of [["MAR", ".mar-card"], ["Medications", "#chart-meds"], ["Documents", "#chart-documents"], ["Family access", "#chart-family-access"]]) {
        await bar(page).getByRole("button", { name: /Sections/ }).click();
        await sheet(page).getByRole("button", { name, exact: true }).click();
        await expect(sheet(page)).toHaveCount(0);
        await expect(label(page)).toHaveText(name);
        await expectLanded(page, card);
        await shot(page, `jump-${name.replace(" ", "-")}-${width}`);
      }
    });

    test("a link to a section clears the bar, though the bar grows for its name", async ({ page }) => {
      await openChart(page);
      for (const [name, id] of [["Medications", "chart-meds"], ["Documents", "chart-documents"], ["Consents", "chart-consents"]]) {
        await page.evaluate((to) => document.getElementById(to)!.scrollIntoView({ behavior: "instant", block: "start" }), id);
        await expect(label(page)).toHaveText(name);
        await expect
          .poll(async () => (await box(page.locator(`#${id}`))).y - (await box(bar(page))).bottom, { message: name })
          .toBeGreaterThanOrEqual(0);
      }
    });

    test("cards pass under a clear edge, and a focused count keeps its label", async ({ page }) => {
      await openChart(page);
      const count = page.locator("#chart-meds").getByLabel("Pills remaining").first();
      // Half behind the bar, then reached by keyboard or tap.
      await count.evaluate((el) => {
        const under = document.querySelector(".chart-section-nav")!.getBoundingClientRect().bottom;
        window.scrollBy({ top: el.getBoundingClientRect().top - under + 20, behavior: "instant" });
      });
      const edges = await page.evaluate(() => {
        const nav = document.querySelector(".chart-section-nav")!;
        const at = nav.getBoundingClientRect();
        const card = nav.querySelector(".section-picker")!.getBoundingClientRect();
        const middle = at.left + at.width / 2;
        return {
          slit: at.top - document.querySelector(".topbar")!.getBoundingClientRect().bottom,
          // Page colour, not the next card, for 8px below the bar's own card.
          belowCard: [7, 12].every((d) => nav.contains(document.elementFromPoint(middle, card.bottom + d))),
        };
      });
      expect(edges.slit, "no gap between the header and the bar").toBeLessThanOrEqual(0);
      expect(edges.belowCard, "a clear edge under the bar").toBe(true);
      await shot(page, `under-bar-${width}`);

      await count.focus();
      const under = (await box(bar(page))).bottom;
      const text = await count.evaluate((el) => (el as HTMLInputElement).labels![0].getBoundingClientRect().top);
      expect(text, "the label above the count").toBeGreaterThanOrEqual(under);
      await shot(page, `count-focused-${width}`);
    });

    test("the Sections sheet stays on screen, says when it goes on, and ends clear", async ({ page }) => {
      await openChart(page);
      await bar(page).getByRole("button", { name: /Sections/ }).click();
      const list = sheet(page);
      await expect(list).toBeVisible();
      await list.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      const at = await box(list);
      expect(at.bottom).toBeLessThanOrEqual(height + 0.5);
      for (const row of await list.getByRole("button").all()) expect((await box(row)).height).toBeGreaterThanOrEqual(48);

      /** Lightness at the sheet's last pixels, at its far left, clear of the words and lines. */
      const foot = async () => {
        const strip = await page.screenshot({ clip: { x: at.x + 4, y: height - 4, width: 8, height: 3 } });
        return page.evaluate(async (data) => {
          const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
          const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
          canvas.drawImage(image, 0, 0);
          const [r, g, b] = canvas.getImageData(0, 1, 1, 1).data;
          return r + g + b;
        }, strip.toString("base64"));
      };
      const last = list.getByRole("listitem").last();
      await expect(last).not.toBeInViewport();
      await shot(page, `sheet-open-${width}`);
      const more = await foot();
      await list.locator(".msh-sheet-body").evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: "instant" }));
      await expect(last).toBeInViewport({ ratio: 1 });
      expect(height - (await box(last)).bottom, "room under the last row").toBeGreaterThanOrEqual(16);
      await expect.poll(foot, { message: "more rows below shade the edge; the end does not" }).toBeGreaterThan(more + 20);
      await shot(page, `sheet-end-${width}`);
    });

    test("nothing in the scrolled header runs off the edge", async ({ page }) => {
      await openChart(page);
      await page.evaluate(() => window.scrollTo({ top: 1500, behavior: "instant" }));
      // The initials show only in the wide column; a phone's bar has no room.
      await expect(page.locator(".topbar-actions > .avatar")).toBeHidden();
      for (const part of await page.locator(".topbar button:visible").all()) {
        const at = await box(part);
        expect(at.x).toBeGreaterThanOrEqual(0);
        expect(at.right).toBeLessThanOrEqual(width);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  });
}

test("mobile view on a desktop window: the account initials stand out from the scrolled header", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openChart(page);
  await page.evaluate(() => window.scrollTo({ top: 1500, behavior: "instant" }));
  const initials = page.locator(".topbar-actions > .avatar");
  const at = await box(initials);
  const header = await box(page.locator(".topbar"));
  expect(at.right).toBeLessThanOrEqual(header.right - 16);
  expect(at.bottom).toBeLessThanOrEqual(header.bottom);
  const ratios = await initials.evaluate((el) => {
    const light = (value: string) => {
      const [r, g, b] = value.match(/[\d.]+/g)!.slice(0, 3).map((part) => {
        const s = Number(part) / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, b: string) => {
      const [low, high] = [light(a), light(b)].sort((x, y) => x - y);
      return (high + 0.05) / (low + 0.05);
    };
    const own = getComputedStyle(el);
    return {
      chip: ratio(own.backgroundColor, getComputedStyle(el.closest(".topbar")!).backgroundColor),
      text: ratio(own.color, own.backgroundColor),
    };
  });
  await shot(page, "initials-1440");
  expect(ratios.chip, "chip against the header").toBeGreaterThanOrEqual(3);
  expect(ratios.text, "initials on the chip").toBeGreaterThanOrEqual(4.5);
});
