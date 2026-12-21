import { test, expect, type Page } from "./fixtures";

/**
 * T598 / T569 / T570 / T572 / T600 (Documents & identity-link batch),
 * the parts the demo build can show. The candidate request-link card runs
 * only against hosted Supabase; it is covered by unit tests and pgTAP.
 */
async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("banner").or(page.locator(".topbar"))).toBeVisible({ timeout: 10_000 });
}

test("T598: the chart has its own Documents region with records and signing links", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page);
  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  const region = page.getByRole("region", { name: "Documents" });
  await expect(region).toBeVisible();
  await expect(region.getByRole("heading", { name: "Document records" })).toBeVisible();
  await expect(region.getByText("Ellis Hart · PCSP 2026").first()).toBeVisible();
  await expect(region.getByText(/Effective /).first()).toBeVisible();
  await expect(region.getByRole("heading", { name: "Private signing links" })).toBeVisible();
  await expect(region.getByRole("button", { name: /Prepare a consent packet|Send or resend a signing link/ })).toBeVisible();
  await region.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t598-chart-documents.png` });
  expect(errors).toEqual([]);
});

test("T600: Print profile has a Download PDF beside it and always says what happened", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  const overview = page.locator(".chart-widget.overview");
  const download = page.waitForEvent("download");
  await overview.getByRole("button", { name: "Download PDF" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
  await expect(overview.getByRole("status")).toContainText("downloaded");
});

test("T572: the Documents list names the Individual and the upload date", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Documents", exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "Individual" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Uploaded" })).toBeVisible();
  // The search box says "documents or individuals": a person's name finds their documents.
  await page.getByLabel("Search documents").fill("Harper Soto");
  await expect(page.locator("tbody tr").first()).toContainText("Harper Soto");
  await expect(page.locator("tbody")).not.toContainText("Invalid Date");
});

test("T569/T570: the binder has a Form I-9 slot and the license slot takes a copy", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Employee Hub", exact: true }).first().click();
  await page.getByRole("tab", { name: "New Hire Binder" }).click();
  const binder = page.getByRole("region", { name: "New hire binder" });
  await expect(binder.getByRole("heading", { name: /Identity & eligibility/ })).toBeVisible();
  const i9 = binder.locator(".hub-list-item", { hasText: "Form I-9 and its identity documents" });
  await expect(i9).toContainText("Optional");
  await expect(i9.getByText("Upload", { exact: true })).toBeVisible();
  const license = binder.locator(".hub-list-item", { hasText: "Driver's license copy" });
  await expect(license.getByText(/Upload a copy|Replace/)).toBeVisible();
  await binder.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t569-binder.png` });
});
