import { test, expect, type Page } from "./fixtures";

/**
 * The Medication orders page listed orders but gave no way to begin one: the
 * nurse had to find the person's chart first. New order there asks which
 * Individual and opens that chart with its own order form open. The form, the
 * RN-only rule and the script rule stay the chart's own.
 */
test.setTimeout(120_000);

async function signIn(page: Page, username: string, view: "mobile" | "desktop" = "desktop") {
  await page.setViewportSize(view === "mobile" ? { width: 390, height: 844 } : { width: 1280, height: 900 });
  await page.addInitScript((mode) => localStorage.setItem("complyrer.viewMode", mode), view);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Username")).toBeHidden({ timeout: 30_000 });
}

const goTo = (page: Page, hash: string) => page.evaluate((next) => void (window.location.hash = next), hash);
const card = (page: Page) => page.locator('section[aria-labelledby="med-orders-heading"]');

for (const view of ["desktop", "mobile"] as const) {
  test(`${view}: a nurse starts an order from the Medication orders page`, async ({ page }) => {
    await signIn(page, "cameron.price", view);
    await goTo(page, "#/medication-orders");
    await page.getByRole("button", { name: "New order", exact: true }).click();
    const picker = page.getByRole("combobox", { name: "Individual", exact: true });
    await expect(picker).toBeFocused();
    for (const control of [picker, page.getByRole("button", { name: "Open order form" })]) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(47.5);
    }
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/new-order-picker-${view}.png` });
    await picker.selectOption({ label: await picker.locator("option", { hasText: "Ellis Hart" }).innerText() });
    await page.getByRole("button", { name: "Open order form" }).click();

    // That person's chart, with the one order form open and ready to type in.
    await expect(page.getByRole("heading", { name: "Ellis Hart" }).first()).toBeVisible();
    const form = card(page).getByRole("form", { name: "New medication order" });
    const first = form.getByLabel("Medication name (required)");
    await expect(first).toBeFocused();
    // Cards above it are still loading; it stays on screen while they arrive.
    await page.waitForTimeout(1500);
    await expect(first).toBeInViewport();
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/new-order-form-${view}.png` });

    await first.fill("Loratadine");
    await form.getByLabel("Dose (required)").fill("10 mg");
    await form.getByLabel(/^Dose times/).fill("08:00");
    await form.getByLabel("Prescriber name (required)").fill("Dr. Example");
    await form.getByLabel("Reason for the medication (required)").fill("Seasonal allergies");
    await form.getByRole("button", { name: "Create draft order" }).click();

    // Still a draft that cannot be activated until its script is uploaded.
    const order = card(page).locator("article").filter({ hasText: "Loratadine" });
    await expect(order).toContainText("Waiting for the prescription (script)");
    await order.getByRole("button", { name: "Activate", exact: true }).click();
    await order.getByLabel(/Initial count/).fill("30");
    await expect(order.getByRole("button", { name: "Confirm activation" })).toBeDisabled();

    // Back is the page the nurse came from, and the draft is on it.
    await page.getByRole("button", { name: "Back to Medication orders" }).first().click();
    await expect(page.locator("article").filter({ hasText: "Loratadine" })).toContainText("No script yet");
  });
}

/** Ellis Hart's address, read from the chart the People list opens. */
async function ellisAddress(page: Page) {
  await page.locator(".sidebar").getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  await expect(page).toHaveURL(/#\/plans\//);
  return new URL(page.url()).hash;
}

test("the new order address opens the form for the nurse and nothing for a DSP", async ({ page, browser }) => {
  await signIn(page, "cameron.price");
  const address = `${await ellisAddress(page)}#chart-new-med-order`;
  await goTo(page, address);
  await expect(card(page).getByRole("form", { name: "New medication order" })).toBeVisible();

  const other = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const dsp = await other.newPage();
  await signIn(dsp, "alex.morgan");
  await goTo(dsp, "#/medication-orders");
  await expect(dsp.getByRole("button", { name: "New order", exact: true })).toHaveCount(0);
  await goTo(dsp, address);
  await expect(dsp.getByRole("heading", { name: "Ellis Hart" }).first()).toBeVisible();
  await expect(dsp.locator("#chart-meds")).toBeVisible();
  await expect(dsp.getByLabel("Medication name (required)")).toHaveCount(0);
  await expect(dsp.getByRole("button", { name: "New order", exact: true })).toHaveCount(0);
  await other.close();
});
