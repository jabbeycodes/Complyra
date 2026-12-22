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
    await expectNoClip(page, "open search");

    await page.keyboard.press("Escape");
    await closed("Escape, no query");

    await search.click();
    await page.getByRole("heading", { level: 1 }).click();
    await closed("tap outside");

    await search.click();
    await page.getByRole("button", { name: "Close search" }).click();
    await closed("Close button");

    await search.click();
    await input.fill("Ellis");
    await page.locator(".search-results").getByText("Ellis Hart").first().click();
    await expect(page.locator(".breadcrumb strong")).toHaveText("Ellis Hart", { timeout: 30_000 });
    await closed("picked result");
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
    // The demo has two houses; a third is the case that was cut off.
    await band.evaluate((el) => el.append(el.firstElementChild!.cloneNode(true)));
    const fits = await band.evaluate((el) => {
      const right = el.getBoundingClientRect().right;
      return el.scrollWidth <= el.clientWidth && [...el.children].every((c) => c.getBoundingClientRect().right <= right + 1);
    });
    expect(fits).toBe(true);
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
