import { expect, type Locator, type Page } from "./fixtures";

/** The activation link exactly as shown: whole, its code 64 characters long. */
export async function shownActivationLink(dialog: Locator) {
  const link = (await dialog.locator(".candidate-share-url").textContent()) ?? "";
  expect(link).toMatch(/#\/employee-activate\/[0-9a-f]{64}$/);
  return link;
}

export async function activateEmployee(page: Page, link: string, password: string) {
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Activate your employee account" })).toBeVisible();
  await page.getByLabel("Choose a password").fill(password);
  await page.getByLabel("Confirm password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Activate account" }).click();
  await expect(page.getByText("Your account is active.", { exact: false })).toBeVisible();
  await page.getByRole("link", { name: "Go to sign in" }).click();
}
