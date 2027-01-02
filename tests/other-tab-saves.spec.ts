import { test, expect, type Page } from "./fixtures";

// Two tabs of one signed-in nurse on the same chart. What one saves shows in
// the other without a reload, and what is being typed there stays.
// Clock: Ellis Hart's 8:00 dose is open.
test.setTimeout(120_000);
const ELLIS = "/#/plans/00000000-0000-4000-8000-000000000101";
const MED = "Levetiracetam";

const editor = (page: Page) => page.getByRole("form", { name: "Edit allergies" });
const marRow = (page: Page) => page.locator(".mar-list li", { hasText: MED }).first();
const flagged = (page: Page) => [
  page.locator("#chart-meds > article", { hasText: MED }),
  page.getByRole("region", { name: "Medication supply forecast" }).locator("article", { hasText: MED }),
  marRow(page),
];

async function openTwoTabs(page: Page) {
  await page.clock.setFixedTime(new Date("2026-09-12T13:30:00.000Z"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.locator(".sidebar").waitFor();
  await page.goto(ELLIS);
  await expect(marRow(page)).toContainText("Not marked");
  const other = await page.context().newPage();
  await other.clock.setFixedTime(new Date("2026-09-12T13:30:00.000Z"));
  await other.goto(ELLIS);
  await expect(marRow(other)).toContainText("Not marked");
  // A reload would lose this, so it proves the tab was never reloaded.
  await other.evaluate(() => { (window as unknown as { kept: boolean }).kept = true; });
  return other;
}

const neverReloaded = (page: Page) => page.evaluate(() => (window as unknown as { kept?: boolean }).kept === true);

async function saveAllergy(page: Page) {
  await page.getByRole("button", { name: "Edit allergies" }).click();
  await editor(page).getByRole("button", { name: "Add allergen" }).click();
  await editor(page).getByLabel("Allergen").last().fill(MED);
  await editor(page).getByRole("button", { name: "Save allergies" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Save the allergy" }).click();
  await expect(editor(page)).toBeHidden();
}

test("an allergy, then a dose, saved in one tab show in the other", async ({ page }) => {
  const other = await openTwoTabs(page);
  await saveAllergy(page);
  await expect(other.locator(".allergy-card")).toContainText(`${MED} (active)`);
  for (const place of flagged(other)) await expect(place).toContainText("Do not give: allergy on the chart");

  await marRow(other).getByRole("button", { name: "Held", exact: true }).click();
  await marRow(other).getByRole("textbox").first().fill("Called the nurse");
  await marRow(other).getByRole("button", { name: "Save Held" }).click();
  await expect(marRow(other)).not.toContainText("Not marked");
  await expect(marRow(page)).not.toContainText("Not marked");
  await expect(marRow(page)).toContainText("Held");
  expect(await neverReloaded(other)).toBe(true);
});

test("an allergy and a dose reason being typed stay when another tab saves", async ({ page }) => {
  const other = await openTwoTabs(page);
  await marRow(other).getByRole("button", { name: "Refused", exact: true }).click();
  const reason = marRow(other).getByRole("textbox").first();
  await reason.fill("Spat it out");
  await other.getByRole("button", { name: "Edit allergies" }).click();
  await editor(other).getByRole("button", { name: "Add allergen" }).click();
  await editor(other).getByLabel("Allergen").last().fill("Latex gloves");

  await saveAllergy(page);
  await expect(marRow(other)).toContainText("Do not give: allergy on the chart");
  await expect(reason).toHaveValue("Spat it out");
  const names = () => editor(other).getByLabel("Allergen").evaluateAll((rows) => rows.map((row) => (row as HTMLInputElement).value));
  await expect.poll(names).toEqual(expect.arrayContaining(["Latex gloves", MED]));

  await editor(other).getByRole("button", { name: "Save allergies" }).click();
  await expect(editor(other)).toBeHidden();
  for (const tab of [other, page]) {
    await expect(tab.locator(".allergy-card")).toContainText("Latex gloves (active)");
    await expect(tab.locator(".allergy-card")).toContainText(`${MED} (active)`);
  }
  expect(await neverReloaded(other)).toBe(true);
});
