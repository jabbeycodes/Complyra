// Real clock: the fixtures' fake clock hides the browser's navigation entries,
// and reload and Back are what this file is about (as in phone-addresses).
import { test, expect, type Page } from "@playwright/test";

/**
 * Follow-ups to T789 (#604): the phone's Event Reports screen asks for the
 * home itself when none is picked, at its own address, and holds its list and
 * its place in the navigation through reload and Back.
 */
test.setTimeout(120_000);
test.use({ viewport: { width: 390, height: 844 } });

const title = (page: Page) => page.locator(".msh-subheader strong");
const ask = (page: Page) => page.getByRole("heading", { name: "Pick a home to see its event reports" });
const reportsOf = (page: Page, home: string) => page.getByRole("heading", { name: `Event reports (GER) — ${home}` });
const cedar = (page: Page) => page.locator(".msh-main").getByRole("button", { name: /Cedar House/ });
const filing = (page: Page) => page.getByRole("button", { name: "File an incident report" });
const more = (page: Page) => page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /^More/ });
const row = (page: Page) => page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Event Reports/ });

async function signIn(page: Page, address: string, username = "sarah.mitchell") {
  await page.goto(address);
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".msh-main")).toBeVisible({ timeout: 60_000 });
}

async function expectCurrentInMore(page: Page) {
  await more(page).click();
  await expect(row(page)).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("dialog", { name: "More" }).locator('[aria-current="page"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "More" })).toHaveCount(0);
}

test("reload and Back hold the list, the address and the More row", async ({ page }) => {
  await signIn(page, "/");
  await cedar(page).click();
  await expect(page.locator(".msh-greeting")).toBeVisible();
  await more(page).click();
  await row(page).click();
  const rows = page.locator(".msh-main .msh-list .msh-row");
  await expect(rows.first()).toBeVisible();
  const listed = await rows.allInnerTexts();

  const holds = async () => {
    await expect(page).toHaveURL(/#\/event-reports$/);
    await expect(title(page)).toHaveText("Event Reports");
    await expect(reportsOf(page, "Cedar House")).toBeVisible();
    await expect(rows).toHaveText(listed.map((text) => text.replace(/\s+/g, " ").trim()), { useInnerText: true });
    await expect(more(page)).toHaveAttribute("aria-current", "page");
    await expectCurrentInMore(page);
  };
  await holds();
  await page.reload();
  await holds();

  // Away to another screen, and Back to the list.
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /^Tasks/ }).click();
  await expect(title(page)).toHaveText("My Tasks");
  await page.goBack();
  await holds();
  // Back again leaves for the screen it was opened from.
  await page.goBack();
  await expect(page.locator(".msh-greeting")).toBeVisible();
  await expect(page).not.toHaveURL(/event-reports/);
});

test("the direct link with no home picked asks for the home, keeps its address, then shows that home's reports", async ({ page }) => {
  await signIn(page, "/#/event-reports");
  const asks = async () => {
    await expect(ask(page)).toBeVisible();
    await expect(title(page)).toHaveText("Event Reports");
    await expect(page).toHaveURL(/#\/event-reports$/);
    // Nothing that reads as a list, or files against no home.
    await expect(page.getByText(/No reports filed|Loading event reports/)).toHaveCount(0);
    await expect(filing(page)).toHaveCount(0);
  };
  await asks();
  await expectCurrentInMore(page);
  await page.reload();
  await asks();

  await cedar(page).click();
  await expect(reportsOf(page, "Cedar House")).toBeVisible();
  await expect(filing(page)).toBeVisible();
  await expect(ask(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/event-reports$/);
  await page.reload();
  await expect(reportsOf(page, "Cedar House")).toBeVisible();
});

test("More with no home picked asks too, and Back does not walk through a second picker", async ({ page }) => {
  await signIn(page, "/");
  await page.getByRole("button", { name: "‹ Home" }).click();
  await expect(page.getByRole("heading", { name: "Your day today" })).toBeVisible();
  await more(page).click();
  await row(page).click();
  await expect(ask(page)).toBeVisible();
  await cedar(page).click();
  await expect(reportsOf(page, "Cedar House")).toBeVisible();
  await page.goBack();
  await expect(page.locator(".msh-greeting")).toBeVisible();
});

test("a link followed while the shell is up asks at the same address", async ({ page }) => {
  await signIn(page, "/");
  await page.evaluate(() => { window.location.hash = "#/event-reports"; });
  await expect(ask(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/event-reports$/);
});

test("an auditor picks a home and reads, with nothing to file", async ({ page }) => {
  await signIn(page, "/#/event-reports", "mark.delaney");
  await expect(ask(page)).toBeVisible();
  await expect(filing(page)).toHaveCount(0);
  await cedar(page).click();
  await expect(reportsOf(page, "Cedar House")).toBeVisible();
  await expect(page.getByText(/^Read-only/)).toBeVisible();
  await expect(filing(page)).toHaveCount(0);
});

test("HR, who has no Event Reports row, is never asked for a home for it", async ({ page }) => {
  await signIn(page, "/#/event-reports", "tanya.brooks");
  await expect(title(page)).toHaveText("Select your home");
  await expect(page).not.toHaveURL(/event-reports/);
  await expect(ask(page)).toHaveCount(0);
  await cedar(page).click();
  await expect(page.locator(".msh-greeting")).toBeVisible();
  await more(page).click();
  await expect(page.getByRole("dialog", { name: "More" })).toBeVisible();
  await expect(row(page)).toHaveCount(0);
});

for (const width of [320, 360, 390]) {
  test(`the ask fits a ${width}px phone, every home a finger's size and clear of the bars`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    await signIn(page, "/#/event-reports");
    await expect(ask(page)).toBeVisible();
    const header = (await page.locator(".msh-header").boundingBox())!;
    const sub = (await page.locator(".msh-subheader").boundingBox())!;
    const heading = (await ask(page).boundingBox())!;
    expect(sub.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
    expect(heading.y).toBeGreaterThanOrEqual(sub.y + sub.height - 1);
    expect(heading.x + heading.width).toBeLessThanOrEqual(width);
    const homes = page.locator(".msh-main .msh-list .msh-row");
    expect(await homes.count()).toBeGreaterThan(1);
    for (const home of await homes.all()) {
      const box = (await home.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(48);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(await home.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    // The last home scrolls clear of the bottom bar.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const last = (await homes.last().boundingBox())!;
    const bar = (await page.getByRole("navigation", { name: "Mobile" }).boundingBox())!;
    expect(last.y + last.height).toBeLessThanOrEqual(bar.y);
    // Picked from the bottom of the list, its reports open at their top.
    await homes.last().click();
    await expect(page.getByRole("heading", { name: /^Event reports \(GER\)/ })).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
}
