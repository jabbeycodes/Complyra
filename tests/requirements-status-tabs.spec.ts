import { test, expect, type Page } from "./fixtures";

// Page audit (2026-12-01): Requirements had status tabs AND a status
// dropdown that filtered the same list. The tabs are now the one status
// control: every status has one (Expired under Overdue), each shows its
// count, and the dropdown is gone.

async function signIn(page: Page, username: string) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 10_000 });
  await page
    .getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ state: "visible", timeout: 3_000 })
    .catch(() => undefined);
  await page.keyboard.press("Escape");
}

test("Requirements filter by status with tabs only, and each count matches its list", async ({
  page,
}) => {
  await signIn(page, "melissa.grant");
  await page.locator(".sidebar").getByRole("button", { name: "Requirements", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Requirements", exact: true })).toBeVisible();

  // No status dropdown left in the list's filter bar.
  await expect(page.getByLabel("Filter by status", { exact: true })).toHaveCount(0);
  const tabs = page.getByRole("group", { name: "Filter requirements" });
  const overdue = tabs.getByRole("button", { name: /^Overdue/ });
  const count = Number(await overdue.locator("span").textContent());
  expect(count).toBeGreaterThan(0);
  await overdue.click();
  await expect(overdue).toHaveAttribute("aria-pressed", "true");
  const statuses = page.locator(".panel table tbody tr .badge");
  await expect(statuses).toHaveCount(count);
  for (const text of await statuses.allTextContents()) {
    expect(text).toMatch(/Overdue|Expired/);
  }
});
