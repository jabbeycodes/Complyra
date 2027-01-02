import { test, expect, type Page } from "./fixtures";
import { confirmAdmit, fillAdmissionEssentials } from "./admission-intake";

/**
 * Scores matched requirements and consents to a person by house and name, so
 * two Individuals of one name in one house had both sets counted on one of
 * them (and "register tasks overdue" counted both people's on each card).
 */
test.setTimeout(180_000);
const NAME = "Same Name";
const HOUSE = "Shared House";

const sidebar = (page: Page, name: string) =>
  page.locator(".sidebar").getByRole("button", { name, exact: true }).click();

async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
}

/** The demo's own homes are full, so the two share a new one. */
async function addHouse(page: Page) {
  await sidebar(page, "Sites & programs");
  await page.getByRole("button", { name: "Add a site" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a program site" });
  await dialog.getByLabel("Site name").fill(HOUSE);
  await dialog.getByLabel("Address").fill("1 Example Way");
  await dialog.getByRole("button", { name: "Create site" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
}

async function admit(page: Page, born: string) {
  await sidebar(page, "Individuals");
  await page.getByRole("button", { name: "Add an individual" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add an individual" });
  await dialog.getByRole("tab", { name: /Add by hand/ }).click();
  await dialog.getByLabel("Legal name").fill(NAME);
  await dialog.getByLabel("Date of birth").fill(born);
  await dialog.getByLabel("Program site").selectOption({ label: HOUSE });
  await fillAdmissionEssentials(dialog);
  await dialog.getByRole("button", { name: "Add Individual", exact: true }).click();
  await confirmAdmit(page);
  await expect(page.locator(".individual-chart").getByRole("heading", { level: 1, name: NAME })).toBeVisible({ timeout: 20_000 });
}

/** An approved requirement, already overdue, for the nth person of that name. */
async function overdueRequirement(page: Page, nth: 0 | 1, title: string) {
  await sidebar(page, "Requirements");
  await page.getByRole("button", { name: "Add requirement", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Create a requirement draft" });
  await form.getByLabel("Program site").selectOption({ label: HOUSE });
  const person = form.getByLabel("Individual", { exact: true });
  const options = person.locator("option").filter({ hasText: NAME });
  await expect(options).toHaveCount(2);
  await person.selectOption((await options.nth(nth).getAttribute("value"))!);
  await form.getByLabel("Requirement", { exact: true }).fill(title);
  await form.getByLabel("Source document & version").fill("Agency requirement");
  await form.getByLabel("Due date").fill("2026-09-01");
  await form.getByRole("button", { name: "Save draft for review" }).click();
  await page.getByRole("button", { name: title, exact: true }).click();
  await page.getByRole("button", { name: "Approve & activate requirement" }).click();
  await page.getByRole("dialog", { name: "Approve this requirement?" }).getByRole("button", { name: "Approve & activate", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Approve this requirement?" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
}

/** "DMH 0% (9 to fix)" on each of the house's two rows, lowest first. */
async function dmhToFix(page: Page) {
  await sidebar(page, "Dashboard");
  await page.getByLabel("Filter by house", { exact: true }).selectOption({ label: HOUSE });
  const rows = page.getByRole("list", { name: "Scores by Individual" }).locator("button.dash-house-pick");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).not.toContainText("Loading");
  const texts = await rows.allTextContents();
  return texts.map((text) => Number(text.match(/DMH [^·]*\((\d+) to fix\)/)?.[1] ?? 0)).sort((a, b) => a - b);
}

test("two people of one name in one house: each score and card counts only their own items", async ({ page }) => {
  await signIn(page);
  await addHouse(page);
  await admit(page, "1990-05-05");
  await admit(page, "1971-02-03");

  // Both were just admitted: the same consents are missing for each.
  const [low, high] = await dmhToFix(page);
  expect.soft(low, "each has their own missing consents").toBeGreaterThan(0);
  expect.soft(high, "and neither has the other's").toBe(low);

  await overdueRequirement(page, 0, "First person check");
  await overdueRequirement(page, 1, "Second person check one");
  await overdueRequirement(page, 1, "Second person check two");
  expect.soft(await dmhToFix(page), "one more for one, two more for the other").toEqual([low + 1, low + 2]);

  await sidebar(page, "Individuals");
  const cards = page.locator("button.person-card").filter({ hasText: NAME });
  await expect(cards).toHaveCount(2);
  const overdue = (await cards.allTextContents()).map((text) => text.match(/\d+ register tasks? overdue/)?.[0]).sort();
  expect(overdue).toEqual(["1 register task overdue", "2 register tasks overdue"]);
});
