import { test, expect, type Page } from "./fixtures";

// Mobile view residuals (T583, T584, T634, T636, T649, T655). Each check
// runs at phone width and in the 760px mobile column on a desktop window,
// because the column is where the wide tables and the search stayed wide.
test.setTimeout(90_000);

async function openMobile(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 });
  await page.addInitScript(() => window.localStorage.setItem("complyrer.viewMode", "mobile"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const today = page.getByRole("heading", { name: "Today at Cedar House" });
  const home = page.getByRole("button", { name: /Cedar House/ }).first();
  await expect(home).toBeVisible({ timeout: 30_000 });
  if (!(await today.isVisible())) await home.click();
  await expect(today).toBeVisible({ timeout: 30_000 });
}

async function toPage(page: Page, name: string) {
  const menu = page.getByRole("button", { name: "Open navigation" });
  if (!(await menu.isVisible())) {
    await page.getByRole("button", { name: /Appointments/ }).first().click();
  }
  await menu.click();
  await page.locator(".sidebar").getByRole("button", { name, exact: true }).click();
  await expect(page.locator(".breadcrumb strong")).toHaveText(name, { timeout: 30_000 });
}

/** Nothing in the page or the header runs past the column's right edge. */
async function expectNoClip(page: Page, label: string) {
  // Polled: a table takes its stacked form in the frame after it is added
  // (narrowLayout.ts), before it paints but not before a script can look.
  const past = () => page.evaluate(() => {
    const right = document.querySelector(".main-shell")!.getBoundingClientRect().right;
    return [...document.querySelectorAll("main table, main td, main .button, .topbar *")]
      .filter((el) => !el.closest(".sr-only") && el.getBoundingClientRect().right > right + 1)
      .map((el) => `${el.tagName} ${el.textContent?.slice(0, 30)}`);
  });
  await expect.poll(past, { message: `${label}: runs off the right`, timeout: 5_000 }).toEqual([]);
}

for (const width of [390, 1280]) {
  test(`T583/T584 at ${width}px: search opens on its own row and every way out closes it`, async ({ page }) => {
    await openMobile(page, width);
    await toPage(page, "Supply forecast");
    const search = page.locator(".topbar .global-search");
    const input = page.getByLabel("Search people, homes, and requirements");
    const closed = async (how: string) => {
      await expect(search, how).not.toHaveAttribute("data-expanded");
      expect((await search.boundingBox())!.width, how).toBeLessThanOrEqual(49);
    };
    await closed("at rest");

    await search.click();
    await expect(search).toHaveAttribute("data-expanded", "");
    const field = (await search.boundingBox())!;
    const bell = (await page.locator(".topbar .notif-bell").boundingBox())!;
    expect(field.y, "field sits below the bell").toBeGreaterThanOrEqual(bell.y + bell.height - 0.5);
    // On a phone the page's name wraps under the field; it stays readable.
    const name = (await page.locator(".breadcrumb strong").boundingBox())!;
    expect(name.y >= field.y + field.height || name.y + name.height <= field.y, "field clear of the page name").toBe(true);
    await expectNoClip(page, "open search");

    await page.keyboard.press("Escape");
    await closed("Escape, no query");

    await expect(page.getByRole("button", { name: "Open search" })).toBeFocused();

    await search.click();
    const heading = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
    await page.mouse.click(heading.x + 20, heading.y + heading.height / 2);
    await closed("tap outside");

    await search.click();
    const input48 = (await input.boundingBox())!;
    expect(input48.height, "the field is finger-sized").toBeGreaterThanOrEqual(48);
    await page.getByRole("button", { name: "Close search" }).click();
    await closed("Close button");
    await expect(page.getByRole("button", { name: "Open search" })).toBeFocused();

    await search.click();
    await input.fill("Ellis");
    await page.locator(".search-results").getByText("Ellis Hart").first().click();
    await expect(page.locator(".breadcrumb strong")).toHaveText("Ellis Hart", { timeout: 30_000 });
    await closed("picked result");
  });

  // PR #528 review, round 2: a new page used to glide up from where the last
  // one was scrolled to. For that half second its content passed under the
  // header, so a tap aimed at the page landed on the open search field.
  test(`T584 at ${width}px: a page opened from far down starts at the top, so the first outside tap closes search`, async ({ page }) => {
    await openMobile(page, width);
    await toPage(page, "Audit center");
    await expect(page.getByRole("button", { name: "Export audit register" })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Open navigation" }).click();
    const link = page.locator(".sidebar").getByRole("button", { name: "Supply forecast", exact: true });
    await expect(link).toBeVisible();
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    expect(await page.evaluate(() => window.scrollY), "the last page was scrolled down").toBeGreaterThan(400);
    // Read in the page, on the first frame that names the new one: a script
    // out here is too slow to see the glide every time.
    const seen = await link.evaluate(async (el: HTMLElement) => {
      el.click();
      const named = () => document.querySelector(".breadcrumb strong")?.textContent === "Supply forecast";
      while (!named()) await new Promise(requestAnimationFrame);
      const first = window.scrollY;
      await new Promise(requestAnimationFrame);
      return [first, window.scrollY];
    });
    expect(seen, "at the top from the first frame").toEqual([0, 0]);

    const search = page.locator(".topbar .global-search");
    await search.click();
    await expect(search).toHaveAttribute("data-expanded", "");
    const heading = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
    await page.mouse.click(heading.x + 20, heading.y + heading.height / 2);
    await expect(search).not.toHaveAttribute("data-expanded");
  });

  test(`T634/T636/T655 at ${width}px: tables and buttons stay inside the column`, async ({ page }) => {
    await openMobile(page, width);
    await toPage(page, "Checklist assignments");
    const pdf = page.locator(".checklist-row-actions").first().getByRole("button", { name: "PDF" });
    await expect(pdf).toBeVisible({ timeout: 30_000 });
    await expectNoClip(page, "checklist board");
    const actions = (await page.locator(".checklist-row-actions").first().boundingBox())!;
    const card = (await page.locator("table[data-stack] tbody tr").first().boundingBox())!;
    expect(actions.width, "buttons span the card").toBeGreaterThan(card.width - 60);
    expect((await pdf.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await page.locator(".checklist-row-actions").first().getByRole("button", { name: "View answers" }).click();
    const close = page.locator(".checklist-answers-actions").getByRole("button", { name: "Close" });
    expect((await close.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await expectNoClip(page, "answers");

    await toPage(page, "Requirements");
    await expect(page.locator("table[data-stack] tbody tr").first()).toBeVisible();
    await expectNoClip(page, "requirements");

    await toPage(page, "Staff");
    await expect(page.locator("table[data-stack] tbody tr").first()).toBeVisible();
    await expectNoClip(page, "staff");

    await toPage(page, "Audit center");
    await expect(page.getByRole("button", { name: "Export audit register" })).toBeVisible();
    await expectNoClip(page, "audit");
    // Clearing sits with the filters, above the floating navigation.
    const clear = page.getByRole("button", { name: "Clear audit filters" });
    await clear.click();
    await expect(clear).toHaveCount(0);
  });

  test(`T649 at ${width}px: every house on Home is on screen, clear of the nav at the end`, async ({ page }) => {
    await openMobile(page, width);
    const band = page.locator(".msh-band-houses");
    // The demo has two houses. Six saved ones take the real path past four.
    await page.evaluate((key) => {
      const saved = JSON.parse(window.localStorage.getItem(key)!);
      const [first] = saved.db.sites;
      const extra = ["Aspen House", "Birch House", "Elm House", "Hazel House"];
      const have = saved.db.sites.filter((s: { agencyId: string }) => s.agencyId === first.agencyId).length;
      extra.slice(0, 6 - have).forEach((name, n) => saved.db.sites.push({ ...first, id: `site-extra-${n}`, name }));
      window.localStorage.setItem(key, JSON.stringify(saved));
    }, "complyra-v2-meta");
    await page.reload();
    const cards = band.locator(".msh-band-house");
    await expect(cards).toHaveCount(4, { timeout: 30_000 });
    const firstFour = await cards.locator(".msh-band-house-name").allTextContents();
    const more = page.getByRole("button", { name: "Show all 6 houses" });
    expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await more.click();
    await expect(cards).toHaveCount(6);
    const allSix = await cards.locator(".msh-band-house-name").allTextContents();
    expect(allSix.slice(0, 4)).toEqual(firstFour);
    expect(new Set(allSix).size, "six different houses").toBe(6);
    await expect(cards.nth(4)).toBeVisible();
    await expect(cards.nth(5)).toBeVisible();
    const fits = await band.evaluate((el) => {
      const right = el.getBoundingClientRect().right;
      return el.scrollWidth <= el.clientWidth && [...el.children].every((c) => c.getBoundingClientRect().right <= right + 1);
    });
    expect(fits).toBe(true);
    await page.getByRole("button", { name: "Show fewer houses" }).click();
    await expect(cards).toHaveCount(4);
    await more.click();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const covered = () => page.evaluate(() => {
      const nav = [...document.querySelectorAll(".msh-bottomnav, .msh-bottomnav-remnant")].find((n) => n.getBoundingClientRect().height > 0);
      if (!nav) return [];
      const top = nav.getBoundingClientRect().top;
      return [...document.querySelectorAll(".msh-shell *")]
        .filter((el) => !el.children.length && !el.closest(".msh-bottomnav, .msh-bottomnav-remnant") && el.textContent?.trim())
        .filter((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.bottom > top + 1 && r.top < innerHeight; })
        .map((el) => el.textContent!.slice(0, 40));
    });
    await expect.poll(covered).toEqual([]);
  });
}

// PR #528 review: closing the search takes its row out of the header, so the
// page moves up. A tap must never press what arrives under the finger.
test.describe("outside tap with a finger", () => {
  test.use({ hasTouch: true });
  for (const width of [390, 1280]) {
    test(`T584 at ${width}px: the first tap on the page only closes the search`, async ({ page }) => {
      await openMobile(page, width);
      // Tall enough that the button is in view with the page at the top.
      await page.setViewportSize({ width, height: 1200 });
      await toPage(page, "Audit center");
      const target = page.getByRole("button", { name: "Clear audit filters" });
      await expect(target).toBeVisible({ timeout: 30_000 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
      const search = page.locator(".topbar .global-search");
      const center = async () => {
        const box = (await target.boundingBox())!;
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      };
      const atRest = await center();
      const tap = {
        finger: (p: { x: number; y: number }) => page.touchscreen.tap(p.x, p.y),
        mouse: (p: { x: number; y: number }) => page.mouse.click(p.x, p.y),
      };
      for (const [how, press] of Object.entries(tap)) {
        // Where the button will be once the row is gone, then where it is now.
        for (const aim of ["arrives there", "is there"]) {
          await search.click();
          await expect(search).toHaveAttribute("data-expanded", "");
          const open = await center();
          expect(open.y, "the open row pushes the page down").toBeGreaterThan(atRest.y + 24);
          await press(aim === "is there" ? open : atRest);
          await expect(search, `${how}: ${aim}`).not.toHaveAttribute("data-expanded");
          await expect(target, `${how}: ${aim}, not pressed`).toBeVisible();
          expect((await center()).y).toBeCloseTo(atRest.y, 0);
        }
      }
      // The next tap is an ordinary one.
      await page.touchscreen.tap(atRest.x, atRest.y);
      await expect(target).toHaveCount(0);

      // Header controls stay put and work on the first tap.
      const bell = page.locator(".topbar .notif-bell");
      const bellAtRest = (await bell.boundingBox())!;
      await search.click();
      const bellOpen = (await bell.boundingBox())!;
      expect(Math.abs(bellOpen.x - bellAtRest.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(bellOpen.y - bellAtRest.y)).toBeLessThanOrEqual(1);
      await page.touchscreen.tap(bellOpen.x + bellOpen.width / 2, bellOpen.y + bellOpen.height / 2);
      await expect(page.getByRole("dialog").first()).toBeVisible();
      await expect(search).not.toHaveAttribute("data-expanded");
    });
  }
});
