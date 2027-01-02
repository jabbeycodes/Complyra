import { test, expect, type Page } from "./fixtures";

// T645-T648: a brand-new agency administrator, alone, from the setup form to
// the first home. Runs at desktop and phone width.
const shot = (page: Page, name: string) =>
  page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });

const noSideScroll = async (page: Page, width: number) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

async function signIn(page: Page, code: string, username: string, password: string) {
  await page.getByLabel("Provider code").fill(code);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

for (const width of [1440, 390]) {
  test(`a new agency gets from the form to its first home unaided (${width}px)`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/#/setup");

    // T645 and T646 on the form itself.
    await expect(page.getByRole("heading", { name: "What happens next" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Email hello@complyrer.com" })).toHaveAttribute("href", /^mailto:hello@complyrer\.com/);
    // T647: rules are readable before anything is typed; no state is assumed.
    await expect(page.getByLabel("Home state")).toHaveValue("");
    await expect(page.getByLabel("Home state")).toHaveAccessibleDescription(/cannot be changed later/);
    await expect(page.getByLabel("Short name for the provider code")).toHaveAccessibleDescription(/2 to 20 letters or numbers/);
    // T648: required and optional are words, and nothing is marked wrong yet.
    await expect(page.getByText("Required", { exact: true })).toHaveCount(6);
    await expect(page.locator(".field-error")).toHaveCount(0);
    await noSideScroll(page, width);
    await shot(page, "1-form");

    // Sending it empty names each problem and lands on the first one.
    await page.getByRole("button", { name: "Submit agency" }).click();
    await expect(page.locator(".field-error")).toHaveCount(6);
    await expect(page.getByLabel("Agency name")).toBeFocused();
    await expect(page.getByLabel("Agency name")).toHaveAccessibleDescription("Enter the agency name.");
    await shot(page, "2-problems");

    // Typed key by key, as a person does: the username follows the whole name.
    await page.getByLabel("Agency name").pressSequentially("Maplewood Homes");
    await expect(page.getByText("MAPLEWOOD-STATE")).toBeVisible();
    await page.getByLabel("Home state").selectOption("KS");
    await expect(page.getByText("MAPLEWOOD-KS")).toBeVisible();
    await page.getByLabel("Agency email").fill("office@example.invalid");
    await page.getByLabel("First administrator name").pressSequentially("Test Admin");
    await expect(page.getByLabel("Username")).toHaveValue("test.admin");
    await page.getByLabel("Password", { exact: true }).fill("TempPass!1");
    // A code someone else holds is reported on its own field.
    await page.getByLabel("Short name for the provider code").fill("evergreen");
    await page.getByLabel("Home state").selectOption("MO");
    await page.getByRole("button", { name: "Submit agency" }).click();
    await expect(page.getByText("EVERGREEN-MO is already in use. Try a different short name.")).toBeVisible();
    await expect(page.getByLabel("Short name for the provider code")).toBeFocused();
    await page.getByLabel("Short name for the provider code").fill("maplewood");
    await expect(page.locator(".field-error")).toHaveCount(0);
    await page.getByRole("button", { name: "Submit agency" }).click();

    await expect(page.getByRole("heading", { name: "Submitted for review" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "About the review" })).toBeVisible();
    await noSideScroll(page, width);
    await shot(page, "3-submitted");
    await page.getByRole("button", { name: "Continue to sign in" }).click();
    await page.getByLabel("Password", { exact: true }).fill("TempPass!1");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByLabel("Current password", { exact: true }).fill("TempPass!1");
    await page.getByLabel("New password", { exact: true }).fill("Own!pass22");
    await page.getByLabel("Confirm new password").fill("Own!pass22");
    await page.getByRole("button", { name: "Save new password" }).click();

    // Waiting: where they are, what is looked at, and who to ask.
    await expect(page.getByRole("heading", { name: "Waiting for ComplyRer review" })).toBeVisible();
    await expect(page.locator('[aria-current="step"]')).toContainText("ComplyRer reviews your agency");
    await expect(page.getByRole("link", { name: "Email hello@complyrer.com" })).toHaveAttribute("href", /MAPLEWOOD-MO/);
    await noSideScroll(page, width);
    await shot(page, "4-waiting");
    await page.getByRole("button", { name: "Sign out", exact: true }).click();

    // The reviewer sees how to reach them, and approves (desktop console).
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, "COMPLYRER-MO", "platform.owner", "Evergreen!demo1");
    await page.getByRole("button", { name: "Platform", exact: true }).click();
    await expect(page.getByText("office@example.invalid")).toBeVisible();
    await page.getByRole("button", { name: "Approve" }).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("License checked");
    await page.getByRole("button", { name: "Approve agency" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "Your profile" }).click();
    await page.getByRole("dialog", { name: "Your profile" }).getByRole("button", { name: "Sign out" }).click();

    // The first page after approval says what to do, in order.
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "MAPLEWOOD-MO", "test.admin", "Own!pass22");
    await page.getByRole("button", { name: "Skip for now" }).click();
    const steps = page.getByRole("region", { name: "Get your agency ready" });
    await expect(steps).toBeVisible({ timeout: 15_000 });
    await expect(steps.getByText("0 of 5 done.")).toBeVisible();
    await expect(steps.getByRole("listitem").first()).toContainText("Do this next");
    expect((await steps.getByRole("button", { name: "Add a home" }).boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await noSideScroll(page, width);
    await shot(page, "5-first-steps");

    await steps.getByRole("button", { name: "Add a home" }).click();
    await page.getByRole("button", { name: "Add a site" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add a program site" });
    await dialog.getByLabel("Site name").fill("Maple House");
    await dialog.getByLabel("Address").fill("1 Maple Way");
    await dialog.getByRole("button", { name: "Create site" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await page.goto("/#/overview");
    await page.reload();
    await expect(steps.getByText("1 of 5 done.")).toBeVisible({ timeout: 15_000 });
    await expect(steps.getByRole("listitem").nth(1)).toContainText("Do this next");

    await steps.getByRole("button", { name: "Hide this list" }).click();
    await expect(steps).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("banner").or(page.locator(".topbar")).first()).toBeVisible({ timeout: 15_000 });
    await expect(steps).toHaveCount(0);
  });
}

test("an agency that is already running never sees the first-steps list", async ({ page }) => {
  await page.goto("/");
  await signIn(page, "EVERGREEN-MO", "sarah.mitchell", "Evergreen!demo1");
  await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  await shot(page, "running-agency");
  await expect(page.getByRole("region", { name: "Get your agency ready" })).toHaveCount(0);
});

test("T656: a month with no trips explains the blank sheet once", async ({ page }) => {
  await page.goto("/");
  await signIn(page, "EVERGREEN-MO", "sarah.mitchell", "Evergreen!demo1");
  await page.getByRole("button", { name: "Mileage", exact: true }).click();
  await page.getByLabel("Month", { exact: true }).fill("2020-01");
  const note = page.getByText("these give a blank sheet to fill in by hand");
  await expect(note).toHaveCount(1);
  await page.getByRole("tab", { name: /Weekly/ }).click();
  await expect(note).toHaveCount(1);
});
