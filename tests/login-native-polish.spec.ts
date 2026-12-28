import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

test("sign-in offers only sign-in: no setup or interactive-demo entry (T14a)", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Set up an agency" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /interactive demo/i })).toHaveCount(0);
});

test("sign-in footer links are absolute and open outside the sign-in page", async ({ page }) => {
  await page.goto("/");
  const legal = page.getByRole("navigation", { name: "Legal" });
  const origin = new URL(page.url()).origin;
  const expected: Record<string, string> = {
    Privacy: `${origin}/privacy`,
    Terms: `${origin}/terms`,
    Security: `${origin}/security`,
    "Book a demo": "https://complyrer.com/#contact",
  };
  for (const [name, href] of Object.entries(expected)) {
    const link = legal.getByRole("link", { name });
    await expect(link).toHaveAttribute("href", href);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  }
});

test("the setup form opens at its top, even from a scrolled sign-in screen", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Legal" })).toBeVisible();
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  }).toPass();
  await page.evaluate(() => {
    window.location.hash = "#/setup";
  });
  await expect(page.getByRole("heading", { name: "Set up an agency" })).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByText("ComplyRer reviews self-serve setups")).toBeVisible();

  // The disclosure keeps the form's field gap from the next label.
  const summary = page.locator("summary", { hasText: "Optional organization details" });
  const nextLabel = page.getByRole("heading", { name: "The first administrator" });
  const gap = async () => {
    const d = await summary.evaluate((el) => el.parentElement!.getBoundingClientRect().bottom);
    const l = await nextLabel.evaluate((el) => el.getBoundingClientRect().top);
    return l - d;
  };
  expect(await gap()).toBeGreaterThanOrEqual(16);
  await summary.click();
  expect(await gap()).toBeGreaterThanOrEqual(16);

  // Back to sign in is the system's outlined pill, centred, like its siblings.
  const back = page.getByRole("button", { name: "Back to sign in" });
  const style = await back.evaluate((el) => {
    const s = getComputedStyle(el);
    return { radius: parseFloat(s.borderTopLeftRadius), justify: s.justifyContent, size: s.fontSize, width: el.getBoundingClientRect().width };
  });
  const submitWidth = await page.getByRole("button", { name: "Submit agency" }).evaluate((el) => el.getBoundingClientRect().width);
  expect(style.radius).toBeGreaterThanOrEqual(22);
  expect(style.justify).toBe("center");
  expect(style.size).toBe("16px");
  expect(Math.abs(style.width - submitWidth)).toBeLessThan(1);

  await back.click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
});
