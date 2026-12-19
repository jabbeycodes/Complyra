import { test, expect, type Page } from "./fixtures";
import { confirmAdmit, fillAdmissionEssentials } from "./admission-intake";

async function signIn(page: Page, username = "sarah.mitchell") {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("banner").or(page.locator(".topbar"))).toBeVisible({
    timeout: 10_000,
  });
}

const NEW_SITE = "+ Add a new program site…";

test("admin creates a program site from the Add Individual form and keeps what was typed", async ({
  page,
}) => {
  await signIn(page);
  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: "Add an individual" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add an individual" });
  await dialog.getByRole("tab", { name: /Add by hand/ }).click();
  await dialog.getByLabel("Legal name").fill("Rowan Price");
  await dialog.getByLabel("Date of birth").fill("1990-02-14");

  await dialog.getByLabel("Program site").selectOption({ label: NEW_SITE });
  const newSite = dialog.getByRole("group", { name: "New program site" });
  await newSite.getByLabel("Site name").fill("Juniper House");
  await newSite.getByLabel("Address").fill("8 Juniper Court");
  await newSite.getByRole("button", { name: "Create site" }).click();

  await expect(newSite).toBeHidden();
  await expect(dialog.getByLabel("Program site")).toHaveValue(/.+/);
  await expect(dialog.getByLabel("Program site").locator("option:checked")).toHaveText("Juniper House");
  await expect(dialog.getByLabel("Legal name")).toHaveValue("Rowan Price");

  await fillAdmissionEssentials(dialog);
  await dialog.getByRole("button", { name: "Add Individual", exact: true }).click();
  await confirmAdmit(page);
  await expect(page.getByRole("heading", { name: "Rowan Price", exact: true, level: 1 })).toBeVisible();
  await expect(page.locator(".individual-chart")).toContainText("Juniper House");
});

test("cancelling the new site keeps the form and leaves no site behind", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: "Add an individual" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add an individual" });
  await dialog.getByLabel("Program site").selectOption({ label: NEW_SITE });
  const newSite = dialog.getByRole("group", { name: "New program site" });
  await newSite.getByLabel("Site name").fill("Cedar House");
  await newSite.getByLabel("Address").fill("1 Elm Street");
  await newSite.getByRole("button", { name: "Create site" }).click();
  // The existing duplicate-name rule still applies.
  await expect(newSite.getByRole("alert")).toContainText("already exists");
  await newSite.getByRole("button", { name: "Cancel" }).click();
  await expect(newSite).toBeHidden();
  await expect(dialog.getByLabel("Program site")).toHaveValue("");
});

test("a house manager is not offered a new program site", async ({ page }) => {
  await signIn(page, "james.wilson");
  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  // House managers may add Individuals, but only to their own home.
  await page.getByRole("button", { name: "Add an individual" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add an individual" });
  await expect(dialog.getByLabel("Program site").locator("option", { hasText: NEW_SITE })).toHaveCount(0);
});
