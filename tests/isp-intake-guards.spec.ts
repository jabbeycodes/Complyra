import { test, expect, type Page } from "./fixtures";
import { fillAdmissionEssentials } from "./admission-intake";

/** T665: intake guards, one care plan answer on the chart, and search that leaves nothing behind. */
async function signIn(page: Page, username = "sarah.mitchell") {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 10_000 });
}

test("Add Individual is off until complete, says what is missing, and stops at a duplicate", async ({ page }, testInfo) => {
  await signIn(page);
  await page.getByRole("button", { name: "Intake", exact: true }).click();
  await page.getByRole("tab", { name: /Add by hand/ }).click();
  const add = page.getByRole("button", { name: "Add Individual", exact: true });
  await expect(add).toBeDisabled();
  await expect(page.getByText(/^Still needed to activate: legal name, date of birth, program site/)).toBeVisible();
  // Not fullPage: capturing a tall page shrinks the window to 1x1 for a moment,
  // which swaps in the phone shell and resets this form to its first tab.
  await page.screenshot({ path: testInfo.outputPath("intake-empty.png") });

  await page.getByLabel("Legal name").fill("Test Intake Person");
  await page.getByLabel("Date of birth").fill("1993-06-04");
  await fillAdmissionEssentials(page);
  await expect(page.getByText("Still needed to activate: program site.")).toBeVisible();
  await expect(add).toBeDisabled();

  // Someone already on the roster has this DMH ID: the button waits for an
  // answer and a reason, and says so.
  await page.getByLabel(/^DMH ID/).fill("110245");
  await expect(page.getByRole("alert").filter({ hasText: "Possible duplicate" })).toBeVisible();
  const held = page.getByText(/Still needed to activate: .*your answer to the possible duplicate, with how you know/);
  await expect(held).toBeVisible();
  await page.getByLabel("I checked. This is a different person.").check();
  await expect(held).toBeVisible();
  await page.getByLabel(/How do you know/).fill("Different parents on the referral");
  await expect(held).toHaveCount(0);
  await expect(page.getByText("Still needed to activate: program site.")).toBeVisible();
});

test("search says no matches only while it is open, on other pages and signed out", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("Search people, homes, and requirements").fill("handoff");
  await expect(page.locator(".search-results")).toContainText("No matching records");
  await page.waitForTimeout(800); // longer than the kit's own announcement delay
  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await expect(page.locator(".search-results")).toHaveCount(0);
  const leftover = () => page.locator("body").evaluate((body) => /No results|No matching records/.test(body.textContent ?? ""));
  expect(await leftover()).toBe(false);
  await page.getByRole("button", { name: "Your profile" }).click();
  await page.getByRole("dialog", { name: "Your profile" }).getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Provider code")).toBeVisible();
  expect(await leftover()).toBe(false);
});
