import { test, expect, type Page, openMobileMar, homePickerShown } from "./fixtures";

// A count nobody can take must read as unknown, not stocked, on the desktop
// Supply forecast and the phone MAR, until a real count is recorded.
test.setTimeout(60_000);

async function signIn(page: Page) {
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("james.wilson");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("desktop: marking a count unknown takes away the stocked claim; a count brings it back", async ({ page }) => {
  await page.goto("/");
  await signIn(page);
  await page.getByRole("button", { name: "Supply forecast" }).first().click();
  const card = page.locator("article.med-card", { hasText: "Omeprazole" });
  await expect(card.getByText(/On hand: 30 pills/)).toBeVisible();
  await expect(card.getByText(/runs out around/)).toBeVisible();

  await card.getByRole("button", { name: "Record count or delivery" }).click();
  await card.getByRole("button", { name: "Count is unknown" }).click();
  await card.getByLabel(/Why is the count unknown/).fill("Bottle is at the pharmacy");
  await card.getByRole("button", { name: "Mark count unknown" }).click();

  await expect(card.getByText(/Count unknown, needs a count/)).toBeVisible();
  await expect(card.getByRole("status")).toHaveText(/Needs a count/);
  await expect(card.getByText(/Marked unknown .* by James Wilson: Bottle is at the pharmacy/)).toBeVisible();
  await expect(card.getByText(/runs out around|\d+ days? left|Stocked/)).toHaveCount(0);
  await expect(page.getByLabel("Medications needing a count")).toContainText("Omeprazole");

  await card.getByRole("button", { name: "Record count or delivery" }).click();
  await expect(card.getByLabel("Pills remaining")).toHaveValue("");
  await card.getByLabel("Pills remaining").fill("26");
  await card.getByLabel(/Count variance/).fill("Pharmacy returned 26");
  await card.getByRole("button", { name: "Record delivery count" }).click();
  await expect(card.getByText(/On hand: 26 pills/)).toBeVisible();
  await expect(card.getByText(/Count unknown/)).toHaveCount(0);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the MAR shows the unknown count, still records doses, and a count clears it", async ({ page }) => {
    // The demo charts the doses of the day it first signs in, so sign in again
    // the next morning (the idle session has ended) to find one still open.
    await page.goto("/");
    await signIn(page);
    await expect(page.getByText("Select your home").or(page.getByRole("heading", { name: /Today at/ })).first()).toBeVisible({ timeout: 30_000 });
    await page.clock.setFixedTime(new Date("2026-09-13T08:30:00-05:00"));
    await expect(page.getByLabel("Username")).toBeVisible({ timeout: 10_000 });
    await signIn(page);
    if (await homePickerShown(page)) {
      await page.getByRole("button", { name: /Willow House/ }).click();
    }
    await openMobileMar(page);
    await page.getByRole("button", { name: /Reese Lang/ }).click();
    await page.getByRole("button", { name: /8:00 AM/ }).click();
    await page.locator(".msh-med-row", { hasText: "Omeprazole" }).getByRole("button", { name: /\d+ pills left/ }).click();
    await page.getByRole("button", { name: "Count is unknown" }).click();
    const mark = page.getByRole("button", { name: "Mark count unknown" });
    await expect(mark).toBeDisabled();
    // T833: Cancel drops the reason and goes back to the count.
    await page.getByLabel(/Why is the count unknown/).fill("Typed by mistake");
    const cancel = page.getByRole("form", { name: "Mark count unknown" }).getByRole("button", { name: "Cancel" });
    expect((await cancel.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR ?? "playwright-report/screenshots"}/t833-phone-unknown-390.png` });
    await cancel.click();
    await expect(page.getByLabel("Pills now on hand")).toBeVisible();
    await page.getByRole("button", { name: "Count is unknown" }).click();
    await expect(page.getByLabel(/Why is the count unknown/)).toHaveValue("");
    await page.getByLabel(/Why is the count unknown/).fill("Bottle is at the pharmacy");
    expect((await mark.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await mark.click();

    const line = page.getByRole("button", { name: /Count unknown, needs a count/ });
    await expect(line).toBeVisible();
    await expect(page.locator(".msh-med-row", { hasText: "Omeprazole" }).getByText(/pills left/)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // An unknown count never stands in the way of recording a dose.
    await page.getByRole("button", { name: /^Omeprazole/ }).click();
    await page.getByLabel(/I confirm the administered time/).check();
    await page.getByRole("button", { name: "Save record" }).click();
    await expect(page.getByText(/Given by James Wilson/)).toBeVisible();

    await line.click();
    await expect(page.getByText(/Last known on hand/)).toBeVisible();
    await page.getByLabel("Pills now on hand").fill("20");
    await page.getByLabel(/Count variance/).fill("Pharmacy returned 20");
    await page.getByRole("button", { name: "Save count" }).click();
    await expect(page.getByRole("button", { name: /20 pills left · about 20 days/ })).toBeVisible();
  });
});
