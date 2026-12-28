import { test, expect, hubSection, openHubSection, type Page } from "./fixtures";

/**
 * Candidate intake runs only against hosted Supabase (the RPCs hold the
 * encrypted applications). In the demo build there is no hosted backend, so
 * the Candidates area must stay out of the hub rather than break it.
 */
async function openEmployeeHub(page: Page) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".topbar")).toBeVisible();
  await page.getByRole("button", { name: "Employee Hub", exact: true }).first().click();
  await expect(page.getByRole("tab", { name: "Team Compliance" })).toBeVisible();
}

for (const [label, width] of [["desktop", 1440], ["phone", 390]] as const) {
  test(`Employee Hub keeps working with candidate intake unavailable (${label})`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await openEmployeeHub(page);
    await page.setViewportSize({ width, height: 900 });

    // On a phone the tabs are one button and a list (T754).
    const phone = label === "phone";
    if (phone) await expect(hubSection(page)).toBeVisible();
    else await expect(page.getByRole("tablist").first()).toBeVisible();
    await expect(page.getByRole("tab", { name: "Candidates" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Candidate intake" })).toHaveCount(0);

    // Another hub tab still opens and renders.
    if (phone) await openHubSection(page, "Team Compliance");
    else await page.getByRole("tab", { name: "Team Compliance" }).click();
    await expect(page.getByRole("region", { name: "Team compliance" })).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/candidate-intake-hub-${label}.png`, fullPage: true });
    expect(errors).toEqual([]);
  });
}
