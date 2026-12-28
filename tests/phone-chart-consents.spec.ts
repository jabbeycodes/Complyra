import { test, expect, homePickerShown, type Locator, type Page } from "./fixtures";

/**
 * An Individual's consents keep every word and button inside their card with
 * the version history open: on a phone, in the mobile view's column on a wide
 * window (where "Given by" and Record revocation were cut off; sim finding,
 * 2026-12-27), and in the register's side panel.
 */
test.setTimeout(90_000);
const TAP = 48;
const ELLIS = "#/plans/00000000-0000-4000-8000-000000000101";

async function signIn(page: Page, mode: "mobile" | "desktop") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((to) => window.localStorage.setItem("complyrer.viewMode", to), mode);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  if (mode === "desktop") await expect(page.locator(".app-shell")).toBeVisible({ timeout: 30_000 });
  else if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
}
async function openPanel(page: Page) {
  await page.evaluate(() => (location.hash = "#/consents"));
  await page.getByRole("button", { name: /^All/ }).click();
  await page.locator(".cw-name", { hasText: "Ellis Hart" }).click();
  return page.getByRole("dialog", { name: "Ellis Hart" }).locator("#chart-consents");
}
/** Opens the version history of a consent that can be revoked. */
async function openHistory(record: Locator) {
  const row = record.locator(".consent-table tbody tr").filter({ hasText: "Record revocation" }).first();
  await row.getByText(/^Version history \(\d+\)$/).click();
  await expect(row.getByText(/^Given by /).first()).toBeVisible();
  await expect(row.getByRole("button", { name: "Record revocation" }).first()).toBeVisible();
  return row;
}
/** What passes the inner edge of its card, or scrolls sideways. */
const pastTheCard = (record: Locator) =>
  record.evaluate((el) => {
    const out: string[] = [];
    for (const card of el.querySelectorAll(".cx-block, .consent-version")) {
      const edge = card.getBoundingClientRect().right - parseFloat(getComputedStyle(card).paddingRight) + 0.5;
      for (const node of card.querySelectorAll("*")) {
        if (node.closest("thead, caption, .sr-only") || node.getBoundingClientRect().right <= edge) continue;
        out.push(`${node.tagName} ${node.textContent?.slice(0, 30)}`);
      }
    }
    for (const box of [document.documentElement, ...el.querySelectorAll(".consent-table")]) {
      if (box.scrollWidth > box.clientWidth) out.push(`${box.className} scrolls ${box.scrollWidth} in ${box.clientWidth}`);
    }
    return out;
  });

for (const width of [320, 360, 390, 700, 1280]) {
  test(`mobile view at ${width}px: the chart's consents stay inside their card`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page, "mobile");
    await page.evaluate((to) => void (location.hash = to), ELLIS);
    const record = page.locator("#chart-consents");
    await expect(record.locator(".consent-table")).toBeVisible({ timeout: 30_000 });
    const row = await openHistory(record);
    await expect.poll(() => pastTheCard(record), { timeout: 5_000 }).toEqual([]);

    for (const label of ["Status", "Decision", "Expiry/review"]) {
      const cell = row.locator(`td[data-label="${label}"]`);
      expect(await cell.evaluate((el) => getComputedStyle(el, "::before").content), label).toBe(`"${label}"`);
    }
    const revoke = row.getByRole("button", { name: "Record revocation" }).first();
    for (const control of [revoke, row.getByRole("button", { name: "Renew" }), row.locator("summary")]) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(TAP);
    }
    // The form it opens keeps to the card as well.
    await revoke.click();
    await expect(record.getByLabel("Revocation date")).toBeVisible();
    expect(await pastTheCard(record)).toEqual([]);
  });
}

for (const [mode, width] of [["mobile", 360], ["mobile", 1280], ["desktop", 1440]] as const) {
  test(`${mode} side panel at ${width}px: the same record stays inside its card`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, mode);
    const record = await openPanel(page);
    await openHistory(record);
    await expect.poll(() => pastTheCard(record), { timeout: 5_000 }).toEqual([]);
  });
}

test("the desktop chart's half-width card holds the record too", async ({ page }) => {
  await signIn(page, "desktop");
  await page.evaluate((to) => void (location.hash = to), ELLIS);
  const record = page.locator("#chart-consents");
  await openHistory(record);
  await expect.poll(() => pastTheCard(record), { timeout: 5_000 }).toEqual([]);
});
