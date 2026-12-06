import { test, expect, type Page } from "./fixtures";

async function dismissTour(page: Page) {
  await page
    .getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ state: "visible", timeout: 3_000 })
    .catch(() => undefined);
  await page.keyboard.press("Escape");
}

async function signIn(
  page: Page,
  agency = "EVERGREEN-MO",
  username = "sarah.mitchell",
) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill(agency);
  await page.getByLabel("Username").fill(username);
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 10_000 });
  await dismissTour(page);
}

async function openNavPage(page: Page, name: string) {
  const menu = page.getByRole("button", { name: "Open navigation" });
  if (await menu.isVisible()) await menu.click();
  await page.locator(".sidebar").getByRole("button", { name, exact: true }).click();
}

test("agency admin cannot see or open AI settings", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);

  await expect(
    page.locator(".sidebar").getByRole("button", { name: "AI settings", exact: true }),
  ).toHaveCount(0);

  await openNavPage(page, "Settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "AI settings" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Verify service account" })).toHaveCount(0);
  await expect(page.getByLabel("AI model name")).toHaveCount(0);

  await page.evaluate(() => {
    location.hash = "AI settings";
  });
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "AI settings" })).toHaveCount(0);
});

test("operator sees the whole AI setup: connection, default model, uses and limits", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, "COMPLYRER-MO", "platform.owner");
  await openNavPage(page, "AI settings");
  await expect(page.getByRole("heading", { name: "AI settings", level: 1 })).toBeVisible();

  const connection = page.getByRole("region", { name: "Connection" });
  await expect(connection).toContainText("Google Vertex AI");
  await connection.getByRole("button", { name: "Check connection" }).click();
  // The local demo has no service account and says so instead of passing.
  await expect(connection.getByRole("alert")).toContainText("local demo");

  const platform = page.getByRole("region", { name: "Default model" });
  await platform.getByLabel("Default model").fill("gemini-2.5-pro");
  await platform.getByRole("button", { name: "Save default model" }).click();
  await expect(page.locator(".toast").filter({ hasText: "Default model saved" })).toBeVisible();

  const limits = page.getByRole("region", { name: "What the AI reads" });
  await expect(limits).toContainText("PCSP extraction");
  await expect(limits).toContainText("Annual physician order extraction");
  await expect(limits).toContainText("15 MB");
  await expect(limits).toContainText("120,000 characters");
});

test("operator turns AI on for an agency only after confirming, and the agency can then use it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, "COMPLYRER-MO", "platform.owner");

  // From the agency's operator Settings, straight to its AI setup.
  await openNavPage(page, "Settings");
  const aiRow = page.getByRole("region", { name: "AI extraction" });
  await aiRow.getByRole("button", { name: "Open AI setup" }).click();
  await expect(page.getByRole("heading", { name: "AI settings", level: 1 })).toBeVisible();

  const agency = page.getByRole("region", { name: "Agency AI extraction" });
  await agency.getByLabel("Agency", { exact: true }).selectOption({ label: "Evergreen Care · EVERGREEN-MO" });
  await expect(agency).toContainText("Off");
  await agency.getByLabel("Turn on AI extraction for this agency").check();
  const save = agency.getByRole("button", { name: "Save agency settings" });
  await expect(save).toBeDisabled();
  await agency.getByLabel(/I confirm the Google Cloud BAA/).check();
  await expect(agency.getByLabel("Model for this agency")).toHaveValue("");
  await save.click();
  await expect(page.locator(".toast").filter({ hasText: "AI extraction is on for Evergreen Care" })).toBeVisible();
  await expect(agency).toContainText("Confirmed by");

  // The agency's own intake form now offers extraction.
  await page.getByRole("button", { name: "Your profile" }).click();
  await page.getByRole("dialog", { name: "Your profile" }).getByRole("button", { name: "Sign out" }).click();
  await signIn(page);
  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: "Add an individual" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add an individual" });
  await expect(dialog.getByText("Extract requirements with AI for my review")).toBeVisible();
  await expect(dialog.getByText("PDF up to 15 MB")).toBeVisible();
});
