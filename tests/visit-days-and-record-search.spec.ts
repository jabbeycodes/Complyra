import { test, expect, type Locator, type Page } from "./fixtures";

/**
 * T797: a visit ahead cannot be completed, and the calendar's count accounts
 * for marked days outside the range. T796: a home's event reports can be
 * searched and filtered, on a desktop and a phone. T802: so can the
 * documents on a chart. Demo sign-ins only.
 */
test.setTimeout(120_000);

async function signIn(page: Page, width: number, username = "sarah.mitchell") {
  if (width > 860) await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.setViewportSize({ width, height: width > 860 ? 1000 : 844 });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".topbar, .msh-main").first()).toBeVisible({ timeout: 60_000 });
}
const shot = (page: Page, name: string) => page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t797-${name}.png` });
async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}
/** Every field and button in here is tall enough to tap. */
async function tappable(scope: Locator) {
  const short = await scope.locator("input, select, button").evaluateAll((els) =>
    els.map((el) => ({ name: el.getAttribute("aria-label") ?? el.textContent, h: el.getBoundingClientRect().height }))
      .filter((row) => row.h > 0 && row.h < 47.5));
  expect(short).toEqual([]);
}

for (const width of [1440, 390, 320]) {
  test(`${width}px: event reports search and filter`, async ({ page }) => {
    await signIn(page, width);
    const phone = width < 860;
    if (phone) {
      await page.goto("/#/event-reports");
      const pick = page.locator(".msh-main").getByRole("button", { name: /Cedar House/ });
      const heading = page.getByRole("heading", { name: "Event reports (GER) — Cedar House" });
      await expect(pick.or(heading).first()).toBeVisible();
      if (!(await heading.isVisible())) await pick.click();
    } else {
      await page.goto("/#/event-reports/ger-showcase-ellis-fall");
      await page.getByRole("button", { name: /^All event reports at/ }).click();
    }
    const rows = phone ? page.locator(".msh-main .msh-list .msh-row") : page.locator(".ger-tab .record-row");
    const find = page.getByRole("search", { name: "Event reports" });
    await expect(rows.first()).toBeVisible();
    const all = await rows.count();
    expect(all).toBeGreaterThan(1);
    await find.getByLabel("Search event reports").fill("fall shower");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Fall");
    await expect(find.getByRole("status")).toHaveText(new RegExp(`^1 of \\d+ reports$`));
    await find.getByRole("button", { name: /^Filters/ }).click();
    await expect(find.getByLabel("Severity")).toBeVisible();
    await tappable(find);
    await fits(page);
    await find.scrollIntoViewIfNeeded();
    await shot(page, `reports-${width}`);
    await find.getByLabel("Event type").selectOption("Illness");
    await expect(page.getByText("No event reports match your search and filters.")).toBeVisible();
    await fits(page);
    await shot(page, `reports-none-${width}`);
    await find.getByRole("button", { name: "Clear filters" }).click();
    await expect(rows).toHaveCount(all);
  });

  test(`${width}px: a chart's documents search, and a visit ahead waits for its day`, async ({ page }) => {
    await signIn(page, 1440);
    await page.locator(".sidebar").getByRole("button", { name: "Individuals", exact: true }).click();
    await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
    await page.setViewportSize({ width, height: width > 860 ? 1000 : 844 });
    const documents = page.locator("#chart-documents");
    const records = documents.locator(".chart-documents-list").first().locator("li");
    await expect(records.first()).toBeVisible();
    const all = await records.count();
    const field = documents.getByLabel("Search this person’s documents");
    const name = (await records.first().locator("strong").innerText()).trim();
    await field.fill(name);
    await expect(records.first()).toContainText(name);
    await tappable(documents.getByRole("search"));
    // Nothing in the section runs past its card.
    expect(await documents.evaluate((card) => {
      const edge = card.getBoundingClientRect().right;
      return [...card.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > edge).map((el) => el.className);
    })).toEqual([]);
    await fits(page);
    await field.scrollIntoViewIfNeeded();
    await shot(page, `documents-${width}`);
    await field.fill("no such paper");
    await expect(documents).toContainText("No documents match “no such paper”.");
    await documents.getByRole("button", { name: "Clear search" }).click();
    await expect(records).toHaveCount(all);

    const health = page.locator(".health-widget");
    await health.getByRole("tab", { name: "Appointments" }).click();
    const ahead = health.locator(".appointment-card").filter({ hasText: "September 22, 2026" });
    await expect(ahead).toContainText("This visit is on September 22, 2026. It can be completed from that day.");
    await expect(ahead.getByRole("button", { name: "Upload consultation form" })).toBeDisabled();
    await fits(page);
    await ahead.scrollIntoViewIfNeeded();
    await shot(page, `visit-ahead-${width}`);
    await ahead.getByRole("button", { name: "Fill in packet" }).click();
    await expect(ahead.getByRole("button", { name: "Sign and save to chart" })).toBeDisabled();
    await expect(ahead.getByRole("button", { name: "Save draft" })).toBeEnabled();
    await expect(ahead).toContainText("You can save a draft now.");
    await fits(page);
  });

  test(`${width}px: the calendar's count accounts for every marked day`, async ({ page }) => {
    await signIn(page, width);
    await page.goto("/#/appointments");
    const line = page.locator(".appointments-calendar .stack-help");
    await expect(line).toContainText("in this range.");
    const counted = async () => {
      const cells = await page.locator('.appointments-cell[aria-label]').evaluateAll((els) =>
        els.map((el) => ({ out: el.classList.contains("muted"), n: Number(/, (\d+) appointment/.exec(el.getAttribute("aria-label")!)?.[1] ?? 0) })));
      return cells.filter((cell) => cell.out).reduce((sum, cell) => sum + cell.n, 0);
    };
    // The demo's past visits sit in September before today: marked, outside the range.
    const outside = await counted();
    expect(outside).toBeGreaterThan(0);
    await expect(line).toContainText(`${outside} more marked in September 2026`);
    await fits(page);
    await line.scrollIntoViewIfNeeded();
    await shot(page, `calendar-${width}`);
  });
}
