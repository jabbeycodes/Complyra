import { test, expect, type Locator, type Page } from "./fixtures";

/**
 * T833: a supply count can be backed out of. Cancel sits beside Record, drops
 * what was typed and leaves the count on file as it was.
 */
test.setTimeout(90_000);

const SHOTS = process.env.WALKTHROUGH_DIR ?? "playwright-report/screenshots";
const SIZES = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 1920, height: 959 },
] as const;

async function signIn(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const picker = page.getByText("Select your home");
  const phone = page.getByRole("navigation", { name: "Mobile" });
  await expect(picker.or(phone).or(page.locator(".sidebar")).first()).toBeVisible({ timeout: 30_000 });
  if (await picker.isVisible()) {
    await page.getByRole("button", { name: /Cedar House/ }).first().click();
    await expect(phone).toBeVisible();
  }
}

const go = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);

/** The saved counts, as the demo keeps them. */
const onFile = (page: Page) =>
  page.evaluate(() => {
    const { db } = JSON.parse(localStorage.getItem("complyra-v2-meta")!);
    return JSON.stringify([db.medications, db.medicationDeliveries, db.medInventory]);
  });

async function fits(page: Page, cancel: Locator, submit: Locator) {
  await cancel.scrollIntoViewIfNeeded();
  const [a, b] = [(await cancel.boundingBox())!, (await submit.boundingBox())!];
  expect(a.height).toBeGreaterThanOrEqual(48);
  expect(b.height).toBeGreaterThanOrEqual(48);
  expect(a.x).toBeGreaterThanOrEqual(0);
  expect(a.x + a.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  const apart = a.x >= b.x + b.width || a.y >= b.y + b.height;
  expect(apart, "Cancel and Record do not touch").toBe(true);
}

for (const size of SIZES) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test("Supply forecast: Cancel closes the count and nothing is saved", async ({ page }) => {
      await signIn(page);
      await go(page, "#/supply-forecast");
      const card = page.locator("article.med-card").filter({ hasText: "On hand:" }).first();
      const opener = card.getByRole("button", { name: "Record count or delivery" });
      await opener.click();
      const pills = card.getByLabel("Pills remaining");
      const before = await pills.inputValue();
      const stored = await onFile(page);
      expect(stored.length).toBeGreaterThan(100);
      await pills.fill("3");
      const cancel = card.getByRole("button", { name: "Cancel", exact: true });
      await fits(page, cancel, card.getByRole("button", { name: "Record delivery count" }));
      await page.screenshot({ path: `${SHOTS}/t833-forecast-${size.width}.png` });
      await cancel.click();
      await expect(pills).toHaveCount(0);
      await expect(opener).toBeFocused();
      await opener.click();
      await expect(pills).toHaveValue(before);

      // "Count is unknown" has its own way back to the count.
      await card.getByRole("button", { name: "Count is unknown" }).click();
      const unknown = card.getByRole("form", { name: "Mark count unknown" });
      await unknown.getByLabel(/Why is the count unknown/).fill("Typed by mistake");
      await fits(page, unknown.getByRole("button", { name: "Cancel" }), unknown.getByRole("button", { name: "Mark count unknown" }));
      await page.screenshot({ path: `${SHOTS}/t833-unknown-${size.width}.png` });
      await unknown.getByRole("button", { name: "Cancel" }).click();
      await expect(unknown).toHaveCount(0);
      await expect(pills).toBeVisible();
      expect(await onFile(page)).toBe(stored);
    });

    test("the chart's count form: Cancel changes puts the figures back", async ({ page }) => {
      await signIn(page);
      await go(page, "#/individuals");
      await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
      const form = page.locator("form.renewal-upload", { hasText: "Pills remaining" }).first();
      const pills = form.getByLabel("Pills remaining");
      await expect(pills).not.toHaveValue("", { timeout: 20_000 });
      const before = await pills.inputValue();
      const stored = await onFile(page);
      const cancel = form.getByRole("button", { name: "Cancel changes" });
      await expect(cancel).toBeDisabled();
      await pills.fill("3");
      await form.getByLabel(/Count variance/).fill("Typed by mistake");
      await fits(page, cancel, form.getByRole("button", { name: "Record delivery count" }));
      await page.screenshot({ path: `${SHOTS}/t833-chart-${size.width}.png` });
      await cancel.click();
      await expect(pills).toHaveValue(before);
      await expect(form.getByLabel(/Count variance/)).toHaveCount(0);
      await expect(cancel).toBeDisabled();
      expect(await onFile(page)).toBe(stored);
    });
  });
}
