import { test, expect, type Page } from "./fixtures";

// Founder request (2026-12-05): the Complyrer logo in the phone header
// was too big. Complyrer shrinks to its small mark and the agency shows
// beside it: the agency's own logo when it has one, otherwise its
// initials and name.
test.use({ viewport: { width: 440, height: 956 } });

async function toShellHome(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const picker = page.getByText("Select your home");
  try {
    await picker.waitFor({ timeout: 20_000 });
    await page.getByRole("button", { name: /Cedar House/ }).click();
  } catch {
    // Already in the shell home.
  }
  await expect(page.getByRole("heading", { name: "Today at Cedar House" })).toBeVisible({
    timeout: 30_000,
  });
}

test("the phone header leads with the agency and keeps Complyrer small", async ({ page }) => {
  await toShellHome(page);
  const brand = page.locator(".msh-header .msh-brand");
  // Complyrer is the small mark only — no large wordmark.
  await expect(brand.locator(".complyrer-word")).toHaveCount(0);
  const mark = await brand.getByRole("img", { name: /ComplyRer/ }).boundingBox();
  expect(mark!.height).toBeLessThanOrEqual(24);
  // The demo agency has a logo: it shows larger than the Complyrer mark,
  // and the name is not repeated beside it.
  const logo = brand.locator(".agency-mark img");
  await expect(logo).toBeVisible();
  const logoBox = await brand.locator(".agency-mark").boundingBox();
  expect(logoBox!.height).toBeGreaterThan(mark!.height);
  await expect(brand.getByText("Evergreen Care", { exact: true })).toHaveCount(0);
});

// Founder correction (2026-12-09, chrome rollout): the lockup sits at the
// band's scale — no taller than the bell and avatar glyph row — and the
// logo blends into the band with no box or edge of its own. Bell and
// avatar stay 48px targets.
test("the phone header lockup sits at the band's scale and blends in", async ({ page }) => {
  await toShellHome(page);
  const header = page.locator(".msh-header");
  const brand = header.locator(".msh-brand");
  const bell = await header.locator(".msh-bell").boundingBox();
  const avatar = await header.locator(".msh-avatar-button").boundingBox();
  expect(bell!.height).toBeGreaterThanOrEqual(48);
  expect(bell!.width).toBeGreaterThanOrEqual(48);
  expect(avatar!.height).toBeGreaterThanOrEqual(48);
  expect(avatar!.width).toBeGreaterThanOrEqual(48);
  const lockup = await brand.boundingBox();
  expect(lockup!.height).toBeLessThanOrEqual(32);
  const logo = brand.locator(".agency-mark");
  const paint = await logo.evaluate((el) => {
    const s = getComputedStyle(el);
    return { bg: s.backgroundColor, border: s.borderTopWidth, shadow: s.boxShadow };
  });
  expect(paint).toEqual({ bg: "rgba(0, 0, 0, 0)", border: "0px", shadow: "none" });
});
