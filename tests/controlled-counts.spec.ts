import { test, expect, type Page } from "./fixtures";

const PASSWORD = "Evergreen!demo1";

async function signIn(page: Page, username: string) {
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible();
}

async function openCounts(page: Page) {
  await page.evaluate(() => { location.hash = "#/controlled-counts"; });
  await expect(page.getByRole("heading", { name: "Controlled counts", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: /shift change/ })).toBeVisible();
}

async function confirmPassword(page: Page) {
  await page.getByLabel("Account password").fill(PASSWORD);
  await page.getByRole("button", { name: "Confirm and sign" }).click();
}

test("two people sign the shift count, and a difference stays open", async ({ page }) => {
  await page.goto("/");
  await signIn(page, "sarah.mitchell");
  await openCounts(page);
  const lorazepam = page.getByLabel(/Lorazepam/);
  await expect(page.locator(".cc-sheet")).not.toContainText("expected");
  await lorazepam.fill("1");
  await page.getByLabel(/Oxycodone/).fill("1");
  for (const note of await page.getByLabel(/say what you know/).all()) await note.fill("Not in the bottle");
  await page.getByRole("button", { name: "Sign as the outgoing staff" }).click();
  await confirmPassword(page);
  await expect(page.getByText("Needs a second signature")).toBeVisible();
  await expect(page.getByRole("button", { name: /sign as the oncoming staff/ })).toHaveCount(0);

  await page.getByRole("button", { name: /Sign out/ }).first().click();
  await signIn(page, "alex.morgan");
  await openCounts(page);
  await page.getByRole("button", { name: /sign as the oncoming staff/ }).click();
  await confirmPassword(page);
  await expect(page.getByText("Signed by two people", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "2 open discrepancies" })).toBeVisible();
});
