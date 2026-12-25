import { test, expect, type Page, openMobileMar, homePickerShown } from "./fixtures";

// A count nobody can take must read as unknown, not stocked, on the desktop
// Supply forecast and the phone MAR, until a real count is recorded.
test.setTimeout(120_000);

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("james.wilson");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("desktop: marking a count unknown takes away the stocked claim; a count brings it back", async ({ page }) => {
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
    await signIn(page);
    if (await homePickerShown(page)) {
      await page.getByRole("button", { name: /Willow House/ }).click();
    }
    await openMobileMar(page);
    await page.getByRole("button", { name: /Reese Lang/ }).click();
    await page.getByRole("button", { name: /8:00 AM/ }).click();
    await page.getByRole("button", { name: /30 pills left/ }).click();
    await page.getByRole("button", { name: "Count is unknown" }).click();
    const mark = page.getByRole("button", { name: "Mark count unknown" });
    await expect(mark).toBeDisabled();
    await page.getByLabel(/Why is the count unknown/).fill("Bottle is at the pharmacy");
    expect((await mark.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await mark.click();

    const line = page.getByRole("button", { name: /Count unknown, needs a count/ });
    await expect(line).toBeVisible();
    await expect(page.getByText(/30 pills left/)).toHaveCount(0);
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
