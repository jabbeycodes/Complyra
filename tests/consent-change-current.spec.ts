import { test, expect, homePickerShown, type Locator, type Page } from "./fixtures";

/**
 * X10: what a person changes is what every part of the page says at once.
 * A consent revoked or activated on the chart reaches the chart's readiness
 * list without a reload, and a consultation packet says what became of it
 * beside its own buttons, on a phone as well.
 */
test.setTimeout(120_000);
const ELLIS = "#/plans/00000000-0000-4000-8000-000000000101";
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/consent-change-${name}.png` });

async function openChart(page: Page, mode: "mobile" | "desktop", { refusePrint = false } = {}) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(({ mode, refusePrint }) => {
    window.localStorage.setItem("complyrer.viewMode", mode);
    Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true });
    if (refusePrint) window.open = () => null;
  }, { mode, refusePrint });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  if (mode === "desktop") await expect(page.locator(".app-shell")).toBeVisible({ timeout: 30_000 });
  else if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await page.evaluate((to) => void (location.hash = to), ELLIS);
  const chart = page.locator(".individual-chart");
  await expect(chart).toBeVisible({ timeout: 30_000 });
  return chart;
}

const sidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Nothing in the box passes its right edge. */
const pastTheEdge = (box: Locator) =>
  box.evaluate((el) => {
    const edge = el.getBoundingClientRect().right + 0.5;
    return [...el.querySelectorAll("*")]
      .filter((node) => !node.closest(".sr-only") && node.getBoundingClientRect().right > edge)
      .map((node) => `${node.tagName} ${node.textContent?.slice(0, 30)}`);
  });

for (const [mode, width] of [["desktop", 1440], ["mobile", 320], ["mobile", 360], ["mobile", 390]] as const) {
  test(`${mode} ${width}px: a consent changed on the chart reaches its readiness list at once`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const chart = await openChart(page, mode);
    const record = chart.locator("#chart-consents");
    const row = record
      .locator(".consent-table tbody tr")
      .filter({ hasText: "(required)" })
      .filter({ hasText: "Record revocation" })
      .first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    const type = (await row.locator(".cx-type").textContent())!;
    const typeRow = record.locator(".consent-table tbody tr").filter({ has: page.locator(".cx-type", { hasText: type }) });
    const listed = chart.locator(`[data-item^="consent:"]`).filter({ hasText: type });
    await expect(listed).toHaveCount(0);

    await typeRow.locator("summary").click();
    await typeRow.getByRole("button", { name: "Record revocation" }).first().click();
    await record.getByLabel("Reason").fill("Guardian withdrew permission.");
    await record.locator("form").getByRole("button", { name: "Record revocation" }).click();
    await expect(listed).toHaveCount(1);

    await typeRow.getByRole("button", { name: /^(New draft|Renew)$/ }).click();
    const form = record.locator("form.cx-form").filter({ hasText: "New consent draft" });
    await form.getByLabel("What the consent covers").fill("Routine care at the home.");
    await form.getByLabel("Giver’s name").fill("Jordan Lee");
    await form.getByLabel("Signed date").fill("2026-09-12");
    await form.getByLabel("Expiry or review date").fill("2027-09-12");
    expect(await pastTheEdge(record)).toEqual([]);
    await form.getByRole("button", { name: "Save draft" }).click();
    const activate = typeRow.getByRole("button", { name: "Activate signed consent" });
    if (!(await activate.isVisible())) await typeRow.locator("summary").click();
    await activate.click();

    await expect(typeRow.locator('td[data-label="Status"]')).not.toContainText("Draft");
    await expect(listed).toHaveCount(0);
    expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
    expect(await pastTheEdge(record)).toEqual([]);
    await typeRow.scrollIntoViewIfNeeded();
    await shot(page, `consents-${mode}-${width}`);
  });
}

for (const width of [320, 360, 390]) {
  test(`${width}px: a consultation packet says what happened beside its buttons`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const chart = await openChart(page, "mobile", { refusePrint: true });
    await chart.getByRole("tab", { name: "Appointments" }).click();
    const card = chart.locator(".appointment-card").filter({ hasText: "September 22, 2026" });
    const download = page.waitForEvent("download", { timeout: 90_000 });
    await card.getByRole("button", { name: "Generate consultation packet" }).click();
    expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
    await expect(card.getByRole("status")).toHaveText("Downloaded.");
    // In view from the button that was tapped, not below the rest of the row.
    await expect(card.getByRole("status")).toBeInViewport();
    await shot(page, `packet-downloaded-${width}`);

    // A print page the browser blocks is said once, and never as a success.
    const print = card.getByRole("button", { name: "Print packet" });
    await print.click();
    await expect(card.getByRole("alert")).toContainText("Nothing was printed. Your browser blocked the print page.");
    await expect(card.getByRole("alert")).toBeInViewport();
    await expect(card.getByRole("alert")).not.toContainText("Download");
    await expect(page.getByText("Nothing was printed.")).toHaveCount(1);
    await expect(card.getByText("Downloaded.")).toHaveCount(0);
    for (const button of [print, card.getByRole("button", { name: "Generate consultation packet" })]) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }
    expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
    expect(await pastTheEdge(card)).toEqual([]);
    await shot(page, `packet-blocked-${width}`);
  });
}
