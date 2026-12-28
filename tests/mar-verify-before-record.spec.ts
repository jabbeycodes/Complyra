import { test, expect, type Locator, type Page, openMobileMar, homePickerShown } from "./fixtures";

// T746 (design audit P0): person, allergies, dose, route, time and directions
// are on screen together with the control that records the dose, on the phone
// and on the chart. Clock pinned to 08:30 Central: Ellis Hart's 8:00 is open.
test.setTimeout(120_000);

async function signIn(page: Page, username = "sarah.mitchell") {
  await page.clock.setFixedTime(new Date("2026-09-12T13:30:00.000Z"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Really on screen: nothing (sticky header, floating navigation) covers it. */
async function expectUncovered(target: Locator) {
  await expect
    .poll(() =>
      target.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const x = box.left + Math.min(box.width / 2, 40);
        return [box.top + 2, box.bottom - 2].every((y) => {
          const hit = document.elementFromPoint(x, y);
          return hit !== null && (el.contains(hit) || hit.contains(el));
        });
      }),
    )
    .toBe(true);
}

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the pass card and the dose form show the check before the save", async ({ page }) => {
    await signIn(page);
    if (await homePickerShown(page)) {
      await page.getByRole("button", { name: /Cedar House/ }).click();
    }
    await openMobileMar(page);
    await page.getByRole("button", { name: /Ellis Hart/ }).click();

    const card = page.getByRole("button", { name: /8:00 AM/ });
    await expect(card).toContainText("Levetiracetam");
    await expect(card).toContainText("Dose 500 mg tablet");
    await expect(card).toContainText("Route Oral");
    await expect(card).toContainText("Directions Twice daily (BID)");
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t746-pass-card.png`, fullPage: true });
    await card.click();

    const row = page.locator(".msh-med-main", { hasText: "Levetiracetam" });
    await expect(row).toContainText("Route Oral");
    await expect(row).toContainText("Directions Twice daily (BID)");
    // Opened from a scrolled list, the form still starts at the check.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await row.click();

    const form = page.locator("form.msh-form");
    const check = form.locator(".med-verify");
    await expect(check).toContainText("Ellis Hart");
    for (const label of ["Dose", "Route", "Scheduled time", "Directions"]) {
      await expect(check.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(page.locator(".allergy-line")).toHaveCount(1);
    const save = form.getByRole("button", { name: "Save record" });
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t746-dose-form.png` });
    for (const part of [
      check.locator(".med-verify-person"),
      check.locator(".allergy-line"),
      check.locator(".med-facts"),
      save,
    ]) {
      await expectUncovered(part);
    }
    const checkBox = (await check.boundingBox())!;
    const saveBox = (await save.boundingBox())!;
    expect(saveBox.y).toBeGreaterThan(checkBox.y + checkBox.height);
    expect(saveBox.height).toBeGreaterThanOrEqual(48);

    // Back returns to the whole pass with the allergy warning.
    await form.getByRole("button", { name: "Back" }).click();
    await expect(page.locator(".allergy-line")).toBeVisible();
    await expect(row).toBeVisible();
  });
});

test.describe("desktop", () => {
  test("the chart MAR keeps the person and allergies in view beside the outcome buttons", async ({ page }) => {
    await signIn(page);
    await page.locator(".sidebar").getByRole("button", { name: "Sites & programs", exact: true }).click();
    await page.locator(".location-card", { hasText: "Cedar" }).first().click();
    await page.getByLabel("Individuals in this house").getByText("Ellis").click();

    const mar = page.locator(".mar-card");
    const row = mar.locator(".mar-row", { hasText: "Levetiracetam" }).last();
    await expect(row.locator(".med-facts")).toContainText("Oral");
    await expect(row.locator(".med-facts")).toContainText("Twice daily (BID)");
    const given = row.getByRole("button", { name: "Given", exact: true });
    // The day's later dose, scrolled well past the top of the card.
    await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t746-chart-mar.png` });
    await expectUncovered(mar.locator(".mar-person .allergy-line"));
    await expectUncovered(row.locator(".med-facts"));
    await expectUncovered(given);
  });
});
