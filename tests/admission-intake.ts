import { expect, type Locator, type Page } from "./fixtures";

/**
 * Fill the admission essentials an Add-by-hand or PCSP intake needs before
 * it can activate (PR #497): sex, plus a guardian or emergency contact with
 * a phone number. `scope` is the Add-an-individual dialog or the Intake page.
 */
export async function fillAdmissionEssentials(scope: Page | Locator) {
  await scope.getByLabel("Sex").selectOption({ label: "Female" });
  await scope.getByLabel("Emergency contact name", { exact: true }).fill("Test Contact");
  await scope.getByLabel("Emergency contact phone", { exact: true }).fill("555-0100");
}

/**
 * Accept the activation preview ("Admit {name} to {site}?") that now opens
 * after the Add Individual button, before anything is created.
 */
export async function confirmAdmit(page: Page) {
  const preview = page.getByRole("alertdialog", { name: /^Admit / });
  await expect(preview).toBeVisible();
  await preview.getByRole("button", { name: "Admit", exact: true }).click();
  await expect(preview).toBeHidden();
}
