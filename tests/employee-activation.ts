import { expect, type Page } from "./fixtures";

export async function activateEmployee(page: Page, link: string, password: string) {
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Activate your employee account" })).toBeVisible();
  await page.getByLabel("Choose a password").fill(password);
  await page.getByLabel("Confirm password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Activate account" }).click();
  await expect(page.getByText("Your account is active.", { exact: false })).toBeVisible();
  await page.getByRole("link", { name: "Go to sign in" }).click();
}
