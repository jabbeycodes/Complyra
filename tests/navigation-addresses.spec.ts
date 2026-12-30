// Real clock: the fixtures' fake clock hides the browser's navigation entries,
// which the app reads to tell a reload from a followed link.
import { expect, test, type Page } from "@playwright/test";

/**
 * The address names the screen: T795 (phone screens that shared Home's
 * address), T803 (Staff "View assignments" opened the binder), T817 (a chart
 * section jump that missed) and T822 (the next sign-in opened the last
 * person's page).
 */
test.setTimeout(120_000);

const PHONE = { width: 390, height: 844 };
const ELLIS = "00000000-0000-4000-8000-000000000101";

async function fillSignIn(page: Page, username: string) {
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

async function openPhone(page: Page, username = "sarah.mitchell", size = PHONE) {
  await page.setViewportSize(size);
  await page.goto("/");
  await fillSignIn(page, username);
  const picker = page.getByText("Select your home");
  await expect(picker.or(page.locator(".msh-greeting"))).toBeVisible({ timeout: 60_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).click();
  await expect(page.locator(".msh-greeting")).toBeVisible();
}

async function openDesktop(page: Page, hash: string, username = "sarah.mitchell") {
  await page.setViewportSize({ width: 1920, height: 959 });
  await page.goto(`/${hash}`);
  await fillSignIn(page, username);
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 60_000 });
}

const title = (page: Page) => page.locator(".msh-subheader strong");

for (const size of [PHONE, { width: 320, height: 568 }]) {
  test(`T795: Report Library keeps its address through a reload and a new tab (${size.width}px)`, async ({ page, context }) => {
    await openPhone(page, "sarah.mitchell", size);
    await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /More/ }).click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Report Library/ }).click();
    await expect(title(page)).toHaveText("Report Library");
    await expect(page).toHaveURL(/#\/report-library$/);
    await page.reload();
    await expect(title(page)).toHaveText("Report Library", { timeout: 30_000 });
    const tab = await context.newPage();
    await tab.setViewportSize(size);
    await tab.goto(page.url());
    await expect(title(tab)).toHaveText("Report Library", { timeout: 30_000 });
    await page.goBack();
    await expect(page.locator(".msh-greeting")).toBeVisible();
    await expect(page).toHaveURL(/#\/overview$/);
  });

  test(`T795: a person's spending keeps the person through a reload, a new tab and Back (${size.width}px)`, async ({ page, context }) => {
    await openPhone(page, "sarah.mitchell", size);
    await page.getByRole("button", { name: /Quick log/ }).first().click();
    await page.getByRole("button", { name: /Personal spending/ }).first().click();
    await page.locator(".msh-people .msh-row", { hasText: "Ellis Hart" }).first().click();
    await page.getByRole("button", { name: /Open personal spending/ }).click();
    await expect(title(page)).toHaveText("Personal spending");
    await expect(page).toHaveURL(new RegExp(`#/people/${ELLIS}/spending$`));
    await page.reload();
    await expect(title(page)).toHaveText("Personal spending", { timeout: 30_000 });
    await expect(page.locator(".msh-main")).toContainText("Ellis");
    const tab = await context.newPage();
    await tab.setViewportSize(size);
    await tab.goto(page.url());
    await expect(title(tab)).toHaveText("Personal spending", { timeout: 30_000 });
    await expect(tab.locator(".msh-main")).toContainText("Ellis");
    await page.goBack();
    await expect(title(page)).toHaveText("Quick log");
    await page.goForward();
    await expect(page.locator(".msh-main")).toContainText("Ellis");
    await expect(title(page)).toHaveText("Personal spending");
  });
}

test("T795: a followed link changes the person on the same screen, and Back returns to the first", async ({ page }) => {
  await openPhone(page);
  await page.evaluate((id) => { location.hash = `#/people/${id}/spending`; }, ELLIS);
  await expect(title(page)).toHaveText("Personal spending");
  await expect(page.locator(".msh-main")).toContainText("Ellis");
  await page.evaluate(() => { location.hash = "#/people"; });
  await page.locator(".msh-row", { hasText: /^(?!.*Ellis)/ }).first().click();
  await expect(page).toHaveURL(/#\/plans\//);
  const id = page.url().split("/plans/")[1].split("#")[0];
  expect(id).not.toBe(ELLIS);
  await page.evaluate((next) => { location.hash = `#/people/${next}/spending`; }, ELLIS);
  await expect(page.locator(".msh-main")).toContainText("Ellis");
  await page.evaluate((next) => { location.hash = `#/people/${next}/spending`; }, id);
  await expect(page.locator(".msh-main")).not.toContainText("Ellis");
  await expect(title(page)).toHaveText("Personal spending");
  await page.goBack();
  await expect(page.locator(".msh-main")).toContainText("Ellis");
});

test("T795: a spending link does not open a person outside the viewer's homes", async ({ page }) => {
  // Casey Adams reads spending, at a home that is not Ellis Hart's.
  await openPhone(page, "casey.adams");
  await page.evaluate((id) => { location.hash = `#/people/${id}/spending`; }, ELLIS);
  await expect(page.locator(".msh-empty")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Ellis");
});

test("T795: a role without spending gets Home and Home's address, not the screen", async ({ page }) => {
  await openPhone(page, "tanya.brooks");
  await page.evaluate((id) => { location.hash = `#/people/${id}/spending`; }, ELLIS);
  await expect(page).not.toHaveURL(/spending/);
  await expect(page.locator(".msh-greeting")).toBeVisible();
});

test("T795: a phone spending link opens that part of the chart on a computer", async ({ page }) => {
  await openDesktop(page, `#/people/${ELLIS}/spending`);
  await expect(page).toHaveURL(new RegExp(`#/plans/${ELLIS}#chart-spending$`));
  await expect(page.locator("#chart-spending")).toBeInViewport({ timeout: 20_000 });
});

test("T803: Staff assignments open that person's assignments, with an address that survives a reload", async ({ page }) => {
  await openDesktop(page, "#/staff");
  for (const name of ["Tanya Brooks", "Alex Morgan"]) {
    await page.getByRole("button", { name: `View assignments for ${name}` }).click();
    const dialog = page.getByRole("dialog", { name: `Assignments for ${name}` });
    await expect(dialog).toContainText("Home house");
    await expect(dialog.getByRole("button", { name: "Add assignment" })).toBeVisible();
    await expect(page).toHaveURL(/#\/staff\/[^/]+\/assignments$/);
    await page.reload();
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await dialog.getByRole("button", { name: /^Close/ }).first().click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/#\/staff$/);
  }
  // Back closes it. The binder and the requirements stay one step away.
  await page.getByRole("button", { name: "View assignments for Alex Morgan" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/#\/staff$/);
  await page.getByRole("button", { name: "View assignments for Alex Morgan" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /requirement/ }).click();
  await expect(page).toHaveURL(/#\/requirements$/);
  await page.goto("/#/staff");
  await page.getByRole("button", { name: "View assignments for Tanya Brooks" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Open New Hire Binder" }).click();
  await expect(page).toHaveURL(/#\/hub\/binder$/);
});

test("T803: an assignments link for someone outside the viewer's list says so", async ({ page }) => {
  await openDesktop(page, "#/staff/not-a-person/assignments");
  await expect(page.getByRole("alert").filter({ hasText: "That staff member is not in your access" })).toBeVisible();
  await expect(page).toHaveURL(/#\/staff$/);
});

/** A card above the section that finishes loading after the jump. */
const lateCard = (page: Page, selector: string) =>
  page.evaluate(async (section) => {
    const late = document.createElement("div");
    late.style.cssText = "height:2500px;grid-column:1/-1";
    const target = document.querySelector(section)!;
    [...document.querySelectorAll(".chart-grid > *")].find((card) => card.contains(target))!.before(late);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  }, selector);

const gapUnderBar = (page: Page, selector: string) =>
  page.evaluate(
    (section) =>
      document.querySelector(section)!.getBoundingClientRect().top -
      document.querySelector(".chart-section-nav")!.getBoundingClientRect().bottom,
    selector,
  );

const SECTIONS = [
  { label: "Health", selector: "#chart-appointments" },
  { label: "MAR", selector: ".mar-card" },
];

for (const { label, selector } of SECTIONS) {
  test(`T817: ${label} stays under the bar and marked while cards above it load (computer)`, async ({ page }) => {
    await openDesktop(page, `#/plans/${ELLIS}`);
    const chip = page.locator(".chart-section-chip", { hasText: new RegExp(`^${label}$`) });
    await chip.click();
    for (const wait of [150, 800]) {
      await page.waitForTimeout(wait);
      await lateCard(page, selector);
    }
    await expect.poll(() => gapUnderBar(page, selector)).toBeLessThan(80);
    expect(await gapUnderBar(page, selector)).toBeGreaterThanOrEqual(0);
    await expect(chip).toHaveAttribute("aria-current", "location");
    // The reader's own scroll ends it: the mark follows them.
    await page.mouse.move(900, 600);
    await page.mouse.wheel(0, -4000);
    await expect(chip).not.toHaveAttribute("aria-current", "location");
    await page.waitForTimeout(300);
    const left = await page.evaluate(() => scrollY);
    await lateCard(page, selector);
    expect(await page.evaluate(() => scrollY)).toBe(left);
  });
}

for (const [name, size, mode] of [
  ["phone", PHONE, "auto"],
  ["phone view in a wide window", { width: 1920, height: 959 }, "mobile"],
] as const) {
  test(`T817: MAR stays under the bar while cards above it load (${name})`, async ({ page }) => {
    await page.addInitScript((m) => localStorage.setItem("complyrer.viewMode", m), mode);
    await page.setViewportSize(size);
    await page.goto(`/#/plans/${ELLIS}`);
    await fillSignIn(page, "sarah.mitchell");
    const bar = page.locator(".chart-section-nav");
    await bar.getByRole("button", { name: /^Section/ }).click({ timeout: 60_000 });
    await page.getByRole("dialog").getByRole("button", { name: "MAR", exact: true }).click();
    await expect(bar).toContainText("MAR");
    await page.waitForTimeout(300);
    await lateCard(page, ".mar-card");
    await expect.poll(() => gapUnderBar(page, ".mar-card")).toBeLessThan(80);
    expect(await gapUnderBar(page, ".mar-card")).toBeGreaterThanOrEqual(0);
    await expect(bar).toContainText("MAR");
  });
}

/** Leaves the chart part-way down, comes Back, and is still being kept there. */
async function backToChart(page: Page) {
  await expect(page.locator(".chart-section-nav")).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(500);
  await page.mouse.move(Math.round(page.viewportSize()!.width / 2), 600);
  await page.mouse.wheel(0, 1500);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(1000);
  await page.waitForTimeout(300);
  const left = await page.evaluate(() => scrollY);
  await page.evaluate(() => { location.hash = "#/staff"; });
  await expect(page.locator(".chart-section-nav")).toHaveCount(0);
  await page.goBack();
  await expect(page.locator(".chart-section-nav")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(left);
  // The app turns scroll anchoring off only while it is keeping the page.
  expect(await page.evaluate(() => document.documentElement.style.overflowAnchor)).toBe("none");
}

test("T817: Back to a chart, then MAR without scrolling, lands on MAR (computer)", async ({ page }) => {
  await openDesktop(page, `#/plans/${ELLIS}`);
  await backToChart(page);
  const chip = page.locator(".chart-section-chip", { hasText: /^MAR$/ });
  // At its place on screen: a scroll to reach it would hand the page back by itself.
  const box = (await chip.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await lateCard(page, ".mar-card");
  await expect.poll(() => gapUnderBar(page, ".mar-card")).toBeLessThan(80);
  expect(await gapUnderBar(page, ".mar-card")).toBeGreaterThanOrEqual(0);
  await expect(chip).toHaveAttribute("aria-current", "location");
  // The reader's own scroll still ends it.
  await page.mouse.move(900, 600);
  await page.mouse.wheel(0, -4000);
  await expect(chip).not.toHaveAttribute("aria-current", "location");
});

test("T817: Back to a chart, then MAR from the sheet, lands on MAR (phone)", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto(`/#/plans/${ELLIS}`);
  await fillSignIn(page, "sarah.mitchell");
  await backToChart(page);
  const bar = page.locator(".chart-section-nav");
  await bar.getByRole("button", { name: /^Section/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "MAR", exact: true }).click();
  await expect(bar).toContainText("MAR");
  await page.waitForTimeout(300);
  await lateCard(page, ".mar-card");
  await expect.poll(() => gapUnderBar(page, ".mar-card")).toBeLessThan(80);
  expect(await gapUnderBar(page, ".mar-card")).toBeGreaterThanOrEqual(0);
  await expect(bar).toContainText("MAR");
});

async function signOutDesktop(page: Page) {
  await page.getByRole("button", { name: "Sign out", exact: true }).first().click();
  await expect(page.getByLabel("Provider code")).toBeVisible();
}

test("T822: the next sign-in opens its own first page, not one the last person left behind", async ({ page }) => {
  await openDesktop(page, "", "sarah.mitchell");
  await page.locator(".sidebar").getByRole("button", { name: "Staff", exact: true }).click();
  await page.locator(".sidebar").getByRole("button", { name: "Requirements", exact: true }).click();
  await expect(page).toHaveURL(/#\/requirements$/);
  await signOutDesktop(page);
  await page.goBack();
  await expect(page.getByLabel("Provider code")).toBeVisible();
  await expect(page).not.toHaveURL(/#\/staff/);
  // Still so when the sign-in page was reloaded in between.
  await page.reload();
  await page.goBack();
  await expect(page.getByLabel("Provider code")).toBeVisible();
  await fillSignIn(page, "james.wilson");
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/#\/overview$/);
});

test("T822: a link followed on the sign-in page still opens after sign-in", async ({ page }) => {
  await openDesktop(page, "", "sarah.mitchell");
  await signOutDesktop(page);
  await page.evaluate(() => { location.hash = "#/staff"; });
  await fillSignIn(page, "sarah.mitchell");
  await expect(page.getByLabel("Search staff")).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/#\/staff$/);
});
