import { test, expect, type Page, homePickerShown } from "./fixtures";

// An allergy that matches a medication already on the MAR: the save is refused
// by name until it is confirmed, and from then on the medication reads "Do not
// give" on the board, on hand, and both MARs. Clock: Ellis Hart's 8:00 is open.
test.setTimeout(120_000);
const ELLIS = "#/plans/00000000-0000-4000-8000-000000000101";

async function recordConflict(page: Page) {
  await page.clock.setFixedTime(new Date("2026-09-12T13:30:00.000Z"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  if (page.viewportSize()!.width > 900) await page.locator(".sidebar").waitFor();
  else if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await page.goto(`/${ELLIS}`);
  await page.getByRole("button", { name: "Edit allergies" }).click();
  const editor = page.getByRole("form", { name: "Edit allergies" });
  await editor.getByRole("button", { name: "Add allergen" }).click();
  await editor.getByLabel("Allergen").last().fill("  LEVETIRACETAM ");
  await editor.getByRole("button", { name: "Save allergies" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("Levetiracetam is an active medication");
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/allergy-conflict-ask.png` });
  // Going back saves nothing and keeps what was typed.
  await ask.getByRole("button", { name: "Go back" }).click();
  // Until the question has finished fading out, it swallows the next press.
  await expect(ask).toHaveCount(0);
  await expect(editor.getByLabel("Allergen").last()).toHaveValue("  LEVETIRACETAM ");
  await expect(editor.getByRole("button", { name: "Save allergies" })).toBeEnabled();
  await editor.getByRole("button", { name: "Save allergies" }).click();
  await ask.getByRole("button", { name: "Save the allergy" }).click();
  await expect(editor).toBeHidden();
}

for (const [name, viewport] of [
  ["desktop", { width: 1440, height: 1050 }],
  ["phone", { width: 390, height: 844 }],
] as const) {
  test(`${name}: the conflict is confirmed, then flagged everywhere the medication shows`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await recordConflict(page);
    const flagged = [
      page.locator("#chart-meds > article", { hasText: "Levetiracetam" }),
      page.getByRole("region", { name: "Medication supply forecast" }).locator("article", { hasText: "Levetiracetam" }),
      page.locator(".mar-list li", { hasText: "Levetiracetam" }).first(),
    ];
    for (const [index, place] of flagged.entries()) {
      await expect(place).toContainText("Do not give: allergy on the chart");
      await place.scrollIntoViewIfNeeded();
      await place.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/allergy-conflict-${name}-${index}.png` });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

    await flagged[2].getByRole("button", { name: "Given", exact: true }).click();
    const ask = page.getByRole("alertdialog");
    await expect(ask).toContainText("Do not give this medication");
    await ask.getByRole("button", { name: "Go back" }).click();
    await expect(ask).toHaveCount(0);
    await expect(flagged[2]).toContainText("Not marked");

    // Taking the allergy off clears the warning everywhere too, with no reload.
    const card = page.locator(".allergy-card");
    await expect(card).toContainText("LEVETIRACETAM (active)");
    await card.getByRole("button", { name: "Edit allergies" }).click();
    await card.locator("fieldset.allergy-row").last().getByRole("button", { name: "Remove" }).click();
    await card.getByRole("button", { name: "Save allergies" }).click();
    await expect(card.getByRole("form")).toBeHidden();
    await expect(card).not.toContainText("LEVETIRACETAM");
    for (const place of flagged) {
      await expect(place).toBeVisible();
      await expect(place).not.toContainText("Do not give");
    }
  });
}
