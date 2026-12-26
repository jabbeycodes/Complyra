import { test, expect, type Page } from "./fixtures";

/**
 * The buttons beside a page's name (PageHeading) on a phone. On a chart, "Back
 * to individuals", the funds balance, "Discharge" and "Move to another house"
 * were squeezed to 48px each on one line, so the words ran over each other.
 * A label must stay inside its button, and nothing in the row may touch.
 */
test.setTimeout(90_000);

async function signIn(page: Page) {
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

async function openChart(page: Page) {
  await page.evaluate(() => (location.hash = "#/individuals"));
  await page.locator(".people-grid button").first().click();
  const heading = page.locator(".individual-chart > .page-heading");
  await expect(heading.getByRole("button", { name: "Move to another house" })).toBeVisible({ timeout: 30_000 });
  await expect(heading.getByText("Personal funds balance")).toBeVisible();
}

/** What is wrong with the row of actions in the page's heading; [] when nothing is. */
const headingFaults = (page: Page) =>
  page.evaluate(() => {
    const row = document.querySelector("main .page-heading .heading-actions");
    if (!row) return ["no heading actions"];
    const faults: string[] = [];
    const outer = row.closest(".page-heading")!.getBoundingClientRect();
    const items = [...row.children].filter((el) => el.checkVisibility());
    const name = (el: Element) => (el.textContent ?? "").trim();
    for (const el of items) {
      const box = el.getBoundingClientRect();
      if (box.left < outer.left - 0.5 || box.right > outer.right + 0.5) faults.push(`${name(el)}: outside the heading`);
      if (!el.matches("button, a")) continue;
      if (box.width < 47.5 || box.height < 47.5) faults.push(`${name(el)}: ${box.width}x${box.height}`);
      const words = document.createRange();
      words.selectNodeContents(el);
      for (const part of words.getClientRects()) {
        if (part.left < box.left - 0.5 || part.right > box.right + 0.5 || part.top < box.top - 0.5 || part.bottom > box.bottom + 0.5) {
          faults.push(`${name(el)}: label runs out of its button`);
          break;
        }
      }
    }
    items.forEach((el, i) => {
      const a = el.getBoundingClientRect();
      for (const other of items.slice(i + 1)) {
        const b = other.getBoundingClientRect();
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) faults.push(`${name(el)} overlaps ${name(other)}`);
      }
    });
    return faults;
  });

test("chart heading: every action is clear of the next at phone widths", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openChart(page);
  // 760 is the mobile view's own column on a wider screen.
  for (const width of [320, 360, 375, 390, 430, 600, 760]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => headingFaults(page), { message: `${width}px`, timeout: 5_000 }).toEqual([]);
    // At 320px it read "Move / to / another / house", four lines tall.
    const move = (await page.getByRole("button", { name: "Move to another house" }).boundingBox())!;
    expect(move.height, `${width}px: one line`).toBeLessThanOrEqual(56);
  }
});

test("chart Overview: no card is wider than its page at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await signIn(page);
  await openChart(page);
  const past = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".chart-widget.overview > section")]
        .filter((el) => el.getBoundingClientRect().right > el.parentElement!.getBoundingClientRect().right - 8)
        .map((el) => el.className),
    );
  await expect(page.locator(".monthly-packet")).toHaveCount(1);
  await expect.poll(past).toEqual([]);
});

test("a pinned Print row is never see-through over the text behind it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openChart(page);
  // Walk the card up from behind the navigation, a few pixels at a time.
  const seen = await page.evaluate(async () => {
    const row = document.querySelector<HTMLElement>(".emergency-sheet .clear-of-nav")!;
    const card = row.parentElement!;
    const top = card.getBoundingClientRect().top + scrollY;
    const values = new Set<string>();
    for (let y = Math.max(0, top - innerHeight); y < top; y += 6) {
      scrollTo({ top: y, behavior: "instant" });
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      values.add(getComputedStyle(row).opacity);
    }
    return [...values].sort();
  });
  expect(seen).toEqual(["0", "1"]);
});
