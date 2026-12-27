import { test, expect, type Page } from "./fixtures";

/**
 * Simulator findings, 2026-12-23. The phone schedule names what is open (or
 * says nothing is) and a shift opens its details; a PDF preview on a phone
 * starts with the page alone; the Employee Hub's header link
 * can be read.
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
async function openMore(page: Page, tile: string) {
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: new RegExp(`^${tile}`) }).click();
}
const openSection = (page: Page) => page.getByRole("region", { name: /^Open shifts \(/ });
const heightOf = async (target: ReturnType<Page["locator"]>) => Math.round((await target.boundingBox())!.height);

for (const width of [390, 727]) {
  test(`an unassigned shift is listed as open and opens its details at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    // Friday noon: the demo's unassigned Friday evening shift is still ahead.
    await page.clock.setFixedTime(new Date("2026-09-11T12:00:00-05:00"));
    await toShellHome(page);
    await openMore(page, "Scheduling");

    await expect(openSection(page).getByRole("heading")).toHaveText("Open shifts (1)");
    const row = openSection(page).getByRole("button", { name: /Open, not offered to staff/ });
    await expect(row).toContainText("Fri, Sep 11 · 3:00 PM – 11:00 PM · Evening shift");
    expect(await heightOf(row)).toBeGreaterThanOrEqual(48);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/open-shifts-${width}.png`, fullPage: true });
    await row.click();

    const sheet = page.getByRole("dialog", { name: "Shift details" });
    await expect(sheet).toContainText("Cedar House");
    for (const name of ["Close", "Assign someone", "Cancel shift"])
      expect(await heightOf(sheet.getByRole("button", { name, exact: true })), name).toBeGreaterThanOrEqual(48);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/shift-details-${width}.png` });
    await sheet.getByRole("button", { name: "Assign someone" }).click();
    await expect(page.getByRole("dialog", { name: "Assign this shift" })).toBeVisible();
    await expect(sheet).toHaveCount(0);
    await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(row).toBeFocused();
  });
}

test("with none open the schedule says so, and an assigned shift still opens", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await toShellHome(page);
  await openMore(page, "Scheduling");
  await expect(openSection(page).getByRole("heading")).toHaveText("Open shifts (0)");
  await expect(openSection(page)).toContainText(
    "No open shifts left at Cedar House this week. 1 shift already ended with nobody assigned.",
  );
  const card = page.locator(".msh-sched-card", { hasText: "Alex Morgan" }).first();
  await card.getByRole("button", { name: /^Alex Morgan/ }).click();
  const sheet = page.getByRole("dialog", { name: "Shift details" });
  await expect(sheet).toContainText("Alex Morgan");
  await expect(sheet).toContainText("8:00 AM – 4:00 PM");
  // That shift is over: its details offer the correction, as its card does, and no way to cancel it.
  await expect(sheet.getByRole("button", { name: "Cancel shift" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Correct past shift" }).click();
  const correction = page.getByRole("dialog", { name: "Correct a past shift" });
  await expect(correction).toBeVisible();
  await correction.getByRole("button", { name: "Cancel", exact: true }).click();
  await card.getByRole("button", { name: /^Alex Morgan/ }).click();
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await expect(sheet).toHaveCount(0);
});

test("hours nobody is scheduled for are named as not covered, apart from open shifts", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Sunday noon: the week is still ahead, and the demo staffs only some of it.
  await page.clock.setFixedTime(new Date("2026-09-06T12:00:00-05:00"));
  await toShellHome(page);
  await openMore(page, "Scheduling");
  await expect(openSection(page).getByRole("heading")).toHaveText("Open shifts (1)");
  await expect(openSection(page)).toContainText(/Not covered: \d+ shifts?\./);
  const monday = page.locator("section.msh-day-group", { has: page.getByRole("heading", { name: /^Mon, Sep 7/ }) });
  await expect(monday).toContainText(/Not covered: .*(AM|PM)/);
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/not-covered-390.png`, fullPage: true });
});

test("a shift assigned from the button above takes its hours off the not-covered line", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2026-09-06T12:00:00-05:00"));
  await toShellHome(page);
  await openMore(page, "Scheduling");
  const monday = page.locator("section.msh-day-group", { has: page.getByRole("heading", { name: /^Mon, Sep 7/ }) });
  const uncovered = async () => Number((await openSection(page).innerText()).match(/Not covered: (\d+) shift/)![1]);
  await expect(monday).toContainText(/Not covered: .*10:00 PM – 6:00 AM/);
  const before = await uncovered();

  await page.getByRole("button", { name: "Assign a shift", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: /^Assign a shift/ });
  await sheet.getByRole("combobox", { name: "Day" }).click();
  await page.getByRole("option", { name: /^Mon, Sep 7/ }).click();
  await sheet.getByRole("button", { name: "Use overnight hours" }).click();
  await sheet.getByRole("combobox", { name: "Who is working" }).click();
  await page.getByRole("option", { name: /Direct support/ }).first().click();
  await expect(sheet.getByText(/this week with this shift/)).toBeVisible({ timeout: 30_000 });
  const reason = sheet.getByLabel(/^Reason/);
  if (await reason.isVisible()) await reason.fill("Working beside a senior staff member");
  await sheet.getByRole("button", { name: "Save shift" }).click();

  await expect(page.getByText(/^Saved and published:/)).toBeVisible();
  await expect(monday).not.toContainText(/Not covered: .*10:00 PM – 6:00 AM/);
  expect(await uncovered()).toBe(before - 1);
  await expect(openSection(page).getByRole("heading")).toHaveText("Open shifts (1)");
});

for (const [name, viewport, pick] of [
  ["390px", { width: 390, height: 844 }, false],
  ["727px", { width: 727, height: 844 }, false],
  ["Mobile view on a 1280px window", { width: 1280, height: 800 }, true],
] as const) {
  test(`a PDF preview starts with the page alone at ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    if (pick) await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "mobile"));
    await toShellHome(page);
    await openMore(page, "Report Library");
    await page.locator(".msh-main .msh-row", { hasText: /emergency sheet/i }).first().click();
    await page.getByRole("button", { name: "Preview", exact: true }).first().click();
    // The page fills the document area: nothing stands beside it.
    const sheet = page.getByRole("dialog").locator(".pdf-page").first();
    await expect(sheet.locator("canvas")).toBeVisible({ timeout: 30_000 });
    const [area, shown] = [await page.locator(".pdf-pages-scroll").boundingBox(), await sheet.boundingBox()];
    expect(shown!.width).toBeGreaterThan(area!.width * 0.85);
    await expect(page.getByRole("dialog").locator("iframe")).toHaveCount(0);
  });
}

test("the Employee Hub header link can be read on its green band", async ({ page }) => {
  await page.setViewportSize({ width: 727, height: 900 });
  await toShellHome(page);
  await page.evaluate(() => void (location.hash = "#/hub"));
  const link = page.getByRole("link", { name: "Scores & what they mean" });
  await expect(link).toBeVisible();
  const contrast = await link.evaluate((el) => {
    const light = (color: string) => {
      const [r, g, b] = color.match(/[\d.]+/g)!.map((part) => {
        const v = Number(part) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const a = light(getComputedStyle(el).color);
    const b = light(getComputedStyle(el.closest(".hub-head-band")!).backgroundColor);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(7);
  expect(await heightOf(link)).toBeGreaterThanOrEqual(48);
});
